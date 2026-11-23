-- Grant intelligence Task 18 fix round 1 (review 1, Important 1, Minors 5 and 6): private.grant_job_failed re-created with its full body
-- (20261124000013_grants_sync_cron.sql) and its grants.
--  * A public job's notice (a source failing, or a public kind) reaches each owner or admin once a day per key, filed under that person's first
--    client (lowest id) that is not deleted and has an active grant workspace. Before, a person was told once per such client. Whether a person
--    was told today is read by key and person alone (notifications_user_id_idx), whatever client it was filed under.
--  * A client's job (client_id set) tells that client's owners and admins, once a day per key, as before.
--  * The source notice gives the next step for its code: a refused key (http_401, http_403), the daily limit (quota_exceeded) or more pages
--    than a daily sync reads (too_many_pages), and says that the next daily sync tries again where it does. A Grants.gov notice says its open
--    grants show Unverified after 72 hours without a sync; SAM.gov programs only say they are kept (a program never shows Unverified).
--  * The reason the sync gave (grant_sources.status_reason) stays while the code is the one it gave, and is cleared for another code.
--  * A re-check's notice says the check runs again at the next daily sync (there is no other way to run one yet).

create or replace function private.grant_job_failed(p_job public.grant_jobs) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := left(coalesce(p_job.last_error_code, 'unknown'), 100);
  v_source text := case p_job.kind when 'sync_grants_gov' then 'grants_gov' when 'sync_sam' then 'sam_listings' end;
  v_name text;
  v_key text;
  v_text text;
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
    v_text := coalesce(v_name, v_source) || ' could not be read (error ' || v_code || '). '
      || case
           when v_code in ('http_401', 'http_403') then 'Check its key in the setup steps on the Sources page. '
           when v_code = 'quota_exceeded' then 'Its daily limit was reached, and a higher limit may be needed (see the setup steps on the Sources page). '
           when v_code = 'too_many_pages' then 'It lists more pages than the daily sync reads; the rest wait until that limit is raised. '
           else '' end
      || case v_source when 'grants_gov' then 'Its grants are kept, and open ones show Unverified after 72 hours without a sync.'
                       else 'Its programs are kept as they were.' end
      || case when v_code = 'too_many_pages' then '' else ' The next daily sync tries again.' end;
  else
    v_key := 'grant_job_failed:' || p_job.kind || ':' || current_date;
    v_text := case p_job.kind
      when 'fetch_detail' then 'A Grants.gov record could not be read again (error ' || v_code || '). The next daily sync tries again.'
      when 'expire_facts' then 'Expired facts could not be marked today (error ' || v_code || '). Tomorrow''s run tries again.'
      when 'recheck' then 'An eligibility re-check after a grant change did not run (error ' || v_code || '). The check runs again at the next daily sync.'
      else 'A grant background job failed (error ' || v_code || ').' end;
  end if;

  if p_job.client_id is not null then
    -- a client's job: its owners and admins, each once a day (one already told today is left out: no repeat, nothing marked unread)
    perform private.grant_notify(p_job.client_id,
      array(select u from unnest(private.grant_admins(p_job.client_id)) u
            where not exists (select 1 from public.notifications n where n.client_id = p_job.client_id and n.engine_key = v_key || ':' || u)),
      v_text, '/clients/' || p_job.client_id || '/grants/sources', v_key);
  else
    -- a public job: each owner or admin of a client with an active grant workspace, once a day, under their first such client
    perform private.grant_notify(x.client_id, array[x.u], v_text, '/clients/' || x.client_id || '/grants/sources', v_key)
    from (select distinct on (u) u, c.id as client_id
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
