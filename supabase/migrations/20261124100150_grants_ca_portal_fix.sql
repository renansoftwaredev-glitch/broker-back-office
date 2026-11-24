-- Grant intelligence Phase 3 Task 45, fix round 1 (ruling T45-e; task-45-review.md Minors 1, 6 and 7). 20261124100149 is unchanged; each
-- function re-created here carries its whole newest body (004500's), its security settings, revokes and grants, and only the change named.
--  * public.grant_program_details_set (M-6): only a California Grants Portal record's details (22023 for any other source, a staff program
--    included, as before).
--  * private.grant_job_failed (M-1, M-7): a sync_ca_portal job that ended source_not_approved tells only the platform agency's owners (approving
--    a source is the platform owner's, GR030), never another agency's people or an admin; nobody while there is no platform agency. One that
--    ended too_many_pages (the sync's daily page cap) says so, and never that the next sync tries again.

-- ---------------------------------------------------------------- M-6: California records only

-- As 20261124100149; new: any source but the California Grants Portal is refused.
create or replace function public.grant_program_details_set(p_opportunity_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad text;
  v_source text;
  v_old public.grant_program_details;
  v_kind text;
  v_coverage text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Program details are a JSON object.' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k where k not in ('deadline_kind', 'coverage') limit 1;
  if v_bad is not null then
    raise exception 'Unknown program detail: %', v_bad using errcode = '22023';
  end if;
  -- for update: grant_program_verify and grant_program_flag lock the grant first too
  select o.source_key into v_source from public.grant_opportunities o where o.id = p_opportunity_id for update;
  if not found then
    raise exception 'No such grant.' using errcode = 'P0002';
  end if;
  -- M-6: the California sync's only; a staff program's details are its verification's
  if v_source <> 'ca_grants_portal' then
    raise exception 'Program details are set here only for a California Grants Portal record.' using errcode = '22023';
  end if;
  select * into v_old from public.grant_program_details d where d.opportunity_id = p_opportunity_id;
  v_kind := case when p ? 'deadline_kind' then coalesce(p ->> 'deadline_kind', 'not_stated') else coalesce(v_old.deadline_kind, 'not_stated') end;
  v_coverage := case when p ? 'coverage' then p ->> 'coverage' else v_old.coverage end;
  insert into public.grant_program_details as d (opportunity_id, deadline_kind, coverage)
  values (p_opportunity_id, v_kind, v_coverage)
  on conflict (opportunity_id) do update set deadline_kind = excluded.deadline_kind, coverage = excluded.coverage
    where (d.deadline_kind, d.coverage) is distinct from (excluded.deadline_kind, excluded.coverage);
end;
$$;
revoke execute on function public.grant_program_details_set(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_program_details_set(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- M-1, M-7: who a failed California sync tells, and in what words

-- As 20261124100149; new: a not-approved California job tells only the platform owner; too_many_pages has its own words.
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
  v_owner_only boolean := p_job.kind = 'sync_ca_portal' and v_code = 'source_not_approved'; -- M-1: a setup step, the platform owner's (GR030)
begin
  if p_job.kind = 'extract_document' then
    if p_job.client_id is not null and coalesce(p_job.payload ->> 'grant_document_id', '') ~ '^[0-9]{1,18}$' then
      perform public.grant_extraction_status(p_job.client_id, (p_job.payload ->> 'grant_document_id')::bigint, null, 'failed', null, null, v_code);
    end if;
    return;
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
              || case when v_code = 'too_many_pages' then '' else ' The next daily sync tries again.' end;
    v_text := v_head || v_setup || v_tail;
    v_team := v_head
              || case when v_setup = '' then ''
                      else 'Sources and their keys are set up by the platform team. If a source stays unavailable, contact support. ' end
              || v_tail;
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
        else 'California grants could not be read from the California Grants Portal (error ' || v_code || '). The grants already stored are kept, open ones show Unverified after 72 hours without a sync, and the next daily sync tries again.' end
      else 'A grant background job failed (error ' || v_code || ').' end;
    v_team := v_text;
  end if;

  if p_job.client_id is not null then
    -- a client's job: its owners and admins, each once a day (one already told today is left out: no repeat, nothing marked unread)
    perform private.grant_notify(p_job.client_id,
      array(select u from unnest(private.grant_admins(p_job.client_id)) u
            where not exists (select 1 from public.notifications n where n.client_id = p_job.client_id and n.engine_key = v_key || ':' || u)),
      case when (select c.agency_id from public.clients c where c.id = p_job.client_id) = v_platform then v_text else v_team end,
      '/clients/' || p_job.client_id || '/grants/sources', v_key);
  else
    -- a public job: each owner or admin of a client with an active grant workspace, once a day, under their first such client. A document's
    -- fetch only its own agency's (an agency's own global or funder item), or the platform agency's for a shared item (only the platform
    -- owner reviews those; nobody while there is no platform agency): Task 13b and its fix round 1 (ruling T13-f)
    if p_job.kind = 'fetch_official_document' then
      v_owner := (select i.owner_agency_id from public.grant_knowledge_items i
                  where i.id = case when coalesce(p_job.payload ->> 'item_id', '') ~ '^[0-9]{1,18}$' then (p_job.payload ->> 'item_id')::bigint end);
    end if;
    perform private.grant_notify(x.client_id, array[x.u], case when x.agency_id = v_platform then v_text else v_team end,
      '/clients/' || x.client_id || '/grants/sources', v_key)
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
