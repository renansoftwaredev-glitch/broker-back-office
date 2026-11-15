-- Grant intelligence Task 24 fix round 1 (review 1: Important 2, Minors 2 and 3; ruling T24-d): the sources' setup is the platform operator's.
--  * private.grant_job_failed is re-created with its full body (20261114001810_grants_sync_notices.sql) and its grants. A source notice whose
--    next step is a setup step (a refused key, http_401 or http_403; the daily limit, quota_exceeded; more pages than the sync reads,
--    too_many_pages) keeps those words for the platform's own agency (private.platform_agency_id(), as Agency HQ's System health), the only
--    one that can take the step. Every other agency, and every agency while there is no platform agency, gets instead: "Sources and their
--    keys are set up by the platform team. If a source stays unavailable, contact support." Other notices read the same for everyone.
--  * public.grant_failed_jobs is re-created (20261114002400_grants_sources_page.sql) with its grants:
--    - the client's own failed jobs and the public ones are each the newest 50, so public failures never push the client's own out (Minor 2)
--    - a public job whose payload names a record (a re-check, a fetch_detail) is listed only when that record is public or the client's
--      agency's own; one naming another agency's staff-entered grant, a record that no longer exists, or no valid id is left out (Minor 3).
--      Still codes, counts and times only: never the payload or the dedupe key.

create or replace function private.grant_job_failed(p_job public.grant_jobs) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := left(coalesce(p_job.last_error_code, 'unknown'), 100);
  v_source text := case p_job.kind when 'sync_grants_gov' then 'grants_gov' when 'sync_sam' then 'sam_listings' end;
  v_name text;
  v_key text;
  v_text text; -- the platform's own agency's words
  v_team text; -- every other agency's
  v_head text;
  v_setup text;
  v_tail text;
  v_platform bigint := private.platform_agency_id();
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
    v_key := 'grant_job_failed:' || p_job.kind || ':' || current_date;
    v_text := case p_job.kind
      when 'fetch_detail' then 'A Grants.gov record could not be read again (error ' || v_code || '). The next daily sync tries again.'
      when 'expire_facts' then 'Expired facts could not be marked today (error ' || v_code || '). Tomorrow''s run tries again.'
      when 'recheck' then 'An eligibility re-check after a grant change did not run (error ' || v_code || '). The check runs again at the next daily sync.'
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
    -- a public job: each owner or admin of a client with an active grant workspace, once a day, under their first such client
    perform private.grant_notify(x.client_id, array[x.u], case when x.agency_id = v_platform then v_text else v_team end,
      '/clients/' || x.client_id || '/grants/sources', v_key)
    from (select distinct on (u) u, c.id as client_id, c.agency_id
          from public.clients c
          cross join lateral unnest(private.grant_admins(c.id)) u
          where c.deleted_at is null
            and exists (select 1 from public.grant_workspaces w where w.client_id = c.id and w.status = 'active')
          order by u, c.id) x
    where not exists (select 1 from public.notifications n where n.user_id = x.u and n.engine_key = v_key || ':' || x.u);
  end if;
exception when others then
  raise warning 'grant_job_failed: job % (%) not reported: %', p_job.id, p_job.kind, sqlstate;
end;
$$;
revoke execute on function private.grant_job_failed(public.grant_jobs) from public, anon, authenticated, service_role;

create or replace function public.grant_failed_jobs(p_client_id bigint)
returns table (id bigint, kind text, attempts int, last_error_code text, created_at timestamptz, finished_at timestamptz, client_job boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency bigint;
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  return query
  select u.id, u.kind, u.attempts, u.last_error_code, u.created_at, u.finished_at, u.client_job
  from (
    (select j.id, j.kind, j.attempts, j.last_error_code, j.created_at, j.finished_at, true as client_job
     from public.grant_jobs j
     where j.status = 'failed' and j.client_id = p_client_id
     order by j.finished_at desc nulls last, j.id desc
     limit 50)
    union all
    (select j.id, j.kind, j.attempts, j.last_error_code, j.created_at, j.finished_at, false
     from public.grant_jobs j
     where j.status = 'failed' and j.client_id is null
       and (not (j.payload ? 'opportunity_id')
            or exists (select 1 from public.grant_opportunities o
                       where o.id = case when (j.payload ->> 'opportunity_id') ~ '^[0-9]{1,18}$' then (j.payload ->> 'opportunity_id')::bigint end
                         and (o.owner_agency_id is null or o.owner_agency_id = v_agency)))
     order by j.finished_at desc nulls last, j.id desc
     limit 50)
  ) u
  order by u.finished_at desc nulls last, u.id desc;
end;
$$;
revoke execute on function public.grant_failed_jobs(bigint) from public, anon;
grant execute on function public.grant_failed_jobs(bigint) to authenticated;
