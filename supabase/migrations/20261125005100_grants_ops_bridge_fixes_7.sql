-- Phase 5 bridges B4 and B6, fix round 7 (task-b456-fix-7-brief.md, ruling 2; review-fix6.md m-1), after 20261125005000.
--  * private.grant_job_failed, re-created whole from its newest body (20261124100206), with its security, empty search path and revokes. A SAM.gov or
--    portal run whose listings match none of the records stored before its last successful run fails with its own code, ids_changed (not retried:
--    runSucceeded), and fails the same way every day until the platform team fixes the reader, so its notice says "Ask the platform team to check this
--    source's reader." in place of "The next daily sync tries again.", to the platform agency and every other agency alike. Every other line is as it was.

-- As 20261124100206, and (fix round 7, m-1) ids_changed's words for SAM.gov and the portal; its comment holds.
create or replace function private.grant_job_failed(p_job public.grant_jobs) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := left(coalesce(p_job.last_error_code, 'unknown'), 100);
  v_source text := case p_job.kind when 'sync_grants_gov' then 'grants_gov' when 'sync_sam' then 'sam_listings' end;
  v_additions boolean := p_job.kind = 'sync_awards' and p_job.payload ->> 'phase' = 'enrich';
  v_name text;
  v_key text;
  v_text text; -- the platform's own agency's words
  v_team text; -- every other agency's
  v_head text;
  v_setup text;
  v_tail text;
  v_platform bigint := private.platform_agency_id();
  v_owner bigint; -- the agency that owns a fetched item (null: a shared item)
  v_for_program boolean; -- fix round 1 (m-1): a failed watch_page job's page is a program's (false: a list of programs, or no such page)
  -- M-1: a setup step, the platform owner's (GR030); Task 48a (M-4): a watched page, which only the platform owner adds and stops
  v_owner_only boolean := (p_job.kind = 'sync_ca_portal' and v_code = 'source_not_approved') or p_job.kind = 'watch_page';
  v_grant bigint; -- final review M-1: the grant a research job read
  v_title text;
  v_path text := '/grants/sources'; -- where the notice links, under each recipient's client
begin
  if p_job.kind = 'build_brief' then
    -- final review M-1: grant_brief_fail tells of a brief that could not be built. FR-1 fix round 1 (FR-n): a job that died with its brief still
    -- building (its own end never ran: the brief could not be read, a bad payload, a crash) fails the brief as grant_brief_fail fails it, which
    -- tells its requester, owners and admins and clears its inputs; a brief the job had already ended was told there
    if coalesce(p_job.payload ->> 'brief_id', '') ~ '^[0-9]{1,18}$' and exists (
         select 1 from public.grant_strategy_briefs b
         where b.id = (p_job.payload ->> 'brief_id')::bigint and b.status = 'building' and b.client_id is not distinct from p_job.client_id) then
      perform public.grant_brief_fail((p_job.payload ->> 'brief_id')::bigint, 'job_failed');
    end if;
    return;
  end if;
  if p_job.kind = 'watch_page' then
    v_for_program := coalesce((select w.opportunity_id is not null from public.grant_watched_pages w
                               where w.id = case when coalesce(p_job.payload ->> 'watched_page_id', '') ~ '^[0-9]{1,18}$'
                                                 then (p_job.payload ->> 'watched_page_id')::bigint end), false);
  end if;
  if p_job.kind = 'extract_document' then
    if p_job.client_id is not null and coalesce(p_job.payload ->> 'grant_document_id', '') ~ '^[0-9]{1,18}$' then
      perform public.grant_extraction_status(p_job.client_id, (p_job.payload ->> 'grant_document_id')::bigint, null, 'failed', null, null, v_code);
    end if;
    return;
  end if;
  if p_job.kind in ('fetch_official_document', 'extract_section', 'infer_profile') then
    select o.id, left(btrim(o.title), 60) into v_grant, v_title -- FR-1 fix round 1: the next step stays within 300 characters
    from public.grant_opportunities o
    where o.id = coalesce(
      case when coalesce(p_job.payload ->> 'opportunity_id', '') ~ '^[0-9]{1,18}$' then (p_job.payload ->> 'opportunity_id')::bigint end,
      (select i.opportunity_id from public.grant_knowledge_items i
       where i.id = case when coalesce(p_job.payload ->> 'item_id', '') ~ '^[0-9]{1,18}$' then (p_job.payload ->> 'item_id')::bigint end));
  end if;

  if v_source is not null then
    update public.grant_sources s
    set status = 'failing', last_error_code = v_code, last_attempt_at = now(),
        status_reason = case when s.last_error_code = v_code then s.status_reason end
    where s.key = v_source
    returning s.name into v_name;
    v_key := 'source_failing:' || v_source || ':' || current_date;
    v_head := coalesce(v_name, v_source) || ' could not be read (error ' || v_code || '). ';
    v_setup := case
                 when v_code in ('http_401', 'http_403') then 'Check its key in the setup steps on the Sources page. '
                 when v_code = 'quota_exceeded' then 'Its daily limit was reached, and a higher limit may be needed (see the setup steps on the Sources page). '
                 when v_code = 'too_many_pages' then 'It lists more pages than the daily sync reads; the rest wait until that limit is raised. '
                 else '' end;
    v_tail := case v_source when 'grants_gov' then 'Its grants are kept, and open ones show Unverified after 72 hours without a sync.'
                            else 'Its programs are kept as they were.' end
              || case when v_code = 'too_many_pages' then ''
                      when v_code = 'ids_changed' then ' Ask the platform team to check this source''s reader.' -- fix round 7 (m-1)
                      else ' The next daily sync tries again.' end;
    v_text := v_head || v_setup || v_tail;
    v_team := v_head
              || case when v_setup = '' then ''
                      else 'Sources and their keys are set up by the platform team. If a source stays unavailable, contact support. ' end
              || v_tail;
  elsif v_grant is not null then
    -- final review M-1: one notice per grant and kind a day, opening that grant's Research page (spec §16.2's words for what to do)
    v_key := 'grant_job_failed:' || p_job.kind || ':' || v_grant || ':' || current_date;
    v_path := '/grants/' || v_grant || '/research';
    v_text := case p_job.kind
      when 'fetch_official_document' then 'An official document of ' || v_title || ' could not be read (error ' || left(v_code, 40)
        || '). What was read before is kept. Open its Research page to check its documents, and add what a document says by hand from the official page.'
      when 'extract_section' then 'A section of ' || v_title || '''s documents could not be read (error ' || left(v_code, 40)
        || '). The other sections stand. Open its Research page to try again, or add the items by hand.'
      else 'The funder research for ' || v_title || ' could not be finished (error ' || left(v_code, 40)
        || '). The sections already read are kept. Open its Research page to start it again.' end;
    v_team := v_text;
  else
    v_key := 'grant_job_failed:' || case when v_additions then 'sync_awards_additions' else p_job.kind end || ':' || current_date;
    v_text := case p_job.kind
      when 'fetch_detail' then 'A Grants.gov record could not be read again (error ' || v_code || '). The next daily sync tries again.'
      when 'expire_facts' then 'Expired facts could not be marked today (error ' || v_code || '). Tomorrow''s run tries again.'
      when 'recheck' then 'An eligibility re-check after a grant change did not run (error ' || v_code || '). The check runs again at the next daily sync.'
      when 'sync_awards' then case when v_additions
        then 'Extra details for award records from NIH or NSF could not be read (error ' || v_code || '). The award records themselves are stored and linked; these details are tried again at the next refresh.'
        else 'Award records could not be read (error ' || v_code || '). The award records already stored are kept, and the daily research run tries again.' end
      when 'sync_ca_portal' then case when v_code = 'source_not_approved'
        then 'California grants were not read: the platform owner has not approved the California Grants Portal on the Sources page yet.'
        when v_code = 'too_many_pages'
        then 'California grants could not all be read (error too_many_pages): the California Grants Portal lists more pages than the daily sync reads. The grants on the pages it read are kept; the rest wait until that limit is raised.'
        when v_code = 'ids_changed' -- fix round 7 (m-1): its next run fails the same way until the platform team fixes the reader
        then 'California grants could not be read from the California Grants Portal (error ids_changed). The grants already stored are kept, and open ones show Unverified after 72 hours without a sync. Ask the platform team to check this source''s reader.'
        else 'California grants could not be read from the California Grants Portal (error ' || v_code || '). The grants already stored are kept, open ones show Unverified after 72 hours without a sync, and the next daily sync tries again.' end
      -- fix round 1 (m-1): a failed job leaves the page due, so the hourly schedule queues it again; a list of programs names no program
      when 'watch_page' then 'An official page could not be checked (error ' || v_code || '). '
        || case when v_for_program then 'Its program keeps its status;' else 'Nothing about any program changed;' end
        || ' the page is checked again within the hour. See Sources, Watched pages.'
      else 'A grant background job failed (error ' || v_code || ').' end;
    v_team := v_text;
  end if;

  if p_job.client_id is not null then
    -- a client's job: its owners and admins, each once a day (one already told today is left out: no repeat, nothing marked unread)
    perform private.grant_notify(p_job.client_id,
      array(select u from unnest(private.grant_admins(p_job.client_id)) u
            where not exists (select 1 from public.notifications n where n.client_id = p_job.client_id and n.engine_key = v_key || ':' || u)),
      case when (select c.agency_id from public.clients c where c.id = p_job.client_id) = v_platform then v_text else v_team end,
      '/clients/' || p_job.client_id || v_path, v_key);
  else
    -- a public job: each owner or admin of a client with an active grant workspace, once a day, under their first such client. A document's
    -- fetch only its own agency's (an agency's own global or funder item), or the platform agency's for a shared item (only the platform
    -- owner reviews those; nobody while there is no platform agency): Task 13b and its fix round 1 (ruling T13-f)
    if p_job.kind = 'fetch_official_document' then
      v_owner := (select i.owner_agency_id from public.grant_knowledge_items i
                  where i.id = case when coalesce(p_job.payload ->> 'item_id', '') ~ '^[0-9]{1,18}$' then (p_job.payload ->> 'item_id')::bigint end);
    end if;
    perform private.grant_notify(x.client_id, array[x.u], case when x.agency_id = v_platform then v_text else v_team end,
      '/clients/' || x.client_id || v_path, v_key)
    from (select distinct on (u) u, c.id as client_id, c.agency_id
          from public.clients c
          cross join lateral unnest(private.grant_admins(c.id)) u
          where c.deleted_at is null
            and exists (select 1 from public.grant_workspaces w where w.client_id = c.id and w.status = 'active')
            and (p_job.kind <> 'fetch_official_document' or c.agency_id = coalesce(v_owner, v_platform))
            and (not v_owner_only or (c.agency_id = v_platform
                                      and exists (select 1 from public.agency_members m where m.agency_id = c.agency_id and m.user_id = u and m.role = 'owner')))
          order by u, c.id) x
    where not exists (select 1 from public.notifications n where n.user_id = x.u and n.engine_key = v_key || ':' || x.u);
  end if;
exception when others then
  raise warning 'grant_job_failed: job % (%) not reported: %', p_job.id, p_job.kind, sqlstate;
end;
$$;
revoke execute on function private.grant_job_failed(public.grant_jobs) from public, anon, authenticated, service_role;
