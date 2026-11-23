-- Grant intelligence Phase 3 Task 48a fix round 1 (task-48a-review.md Minors m-1 to m-3; controller ruling G3D-g). 20261115005020 is unchanged.
-- Each function below is re-created whole from its newest body (named above it), with its security, empty search path, revokes and grants.
--  * m-1: private.grant_job_failed: a failed watch_page job's words depend on its page. A program's page: "Its program keeps its status";
--    a list of programs, or a page that cannot be found: "Nothing about any program changed". Both: "the page is checked again within the
--    hour", since a failed job leaves the page due and the hourly schedule queues it again.
--  * m-2: public.grant_watched_page_set refuses active true, and public.grant_watched_page_add refuses a grant, when the program is retired
--    (22023, "This program is retired, so its page is no longer watched."); public.grant_watch_pages gains program_retired, so the Sources
--    page offers no Watch again for such a page (its return type changes, so it is dropped and created again).
--  * m-3: grant_watched_page_add's public-grant refusal gets its own code, GR057, with the same words (CODE_MESSAGES.GR057).

-- ---------------------------------------------------------------- m-2, m-3: the platform owner's writers

-- As 20261115005020, and: the public-grant refusal is GR057 (m-3), the same words; a retired program's grant is refused with 22023 (m-2). The
-- rest of 004900's and 005020's comments holds: GR030, GR042, 22023 for another shape or address, P0002 for no such grant, 23505 for a
-- page watched already; audited as grant_watched_page.add. Returns the page's id.
create or replace function public.grant_watched_page_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_source public.grant_sources;
  v_url text;
  v_host text;
  v_agency bigint;
  v_grant_source text;
  v_retired boolean;
  v_page public.grant_watched_pages;
begin
  if not public.is_platform_owner() then
    raise exception 'Only the platform owner can do this.' using errcode = 'GR030';
  end if;
  if jsonb_typeof(p) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p) k where k not in ('source_key', 'url', 'opportunity_id', 'interval_hours')) then
    raise exception 'A watched page takes only its source, address, grant and interval.' using errcode = '22023';
  end if;
  select * into v_source from public.grant_sources s where s.key = p ->> 'source_key';
  if v_source.approved_at is null or v_source.automation is distinct from 'allowed' then
    raise exception 'This page may not be checked automatically (its robots file or terms say so). Check it by hand.' using errcode = 'GR042';
  end if;
  v_url := btrim(p ->> 'url');
  v_host := private.grant_page_host(v_url);
  if v_host is null then
    raise exception 'A watched page needs its https address.' using errcode = '22023';
  end if;
  if v_host is distinct from private.grant_page_host(v_source.home_url)
     and not v_host = any (array(select regexp_replace(h, '^www\.', '') from unnest(v_source.allowed_hosts) h)) then
    raise exception 'This page may not be checked automatically (its robots file or terms say so). Check it by hand.' using errcode = 'GR042';
  end if;
  if p ->> 'opportunity_id' is not null then
    select o.owner_agency_id, o.source_key, d.retired_at is not null into v_agency, v_grant_source, v_retired
    from public.grant_opportunities o left join public.grant_program_details d on d.opportunity_id = o.id
    where o.id = (p ->> 'opportunity_id')::bigint;
    if not found then
      raise exception 'No such grant.' using errcode = 'P0002';
    end if;
    -- M-2: only a staff program is flagged, queued and told of from its page (grantStatus reads a public grant's own sync); fix round 1 (m-3):
    -- a code of its own, so the app reads the refusal by its code
    if v_grant_source is distinct from 'staff' then
      raise exception 'A public grant is checked by its own source''s sync. Watch a program staff verified, or a list of programs.' using errcode = 'GR057';
    end if;
    -- fix round 1 (m-2): a retired program's page is never checked (grant_program_retire stops its pages)
    if v_retired then
      raise exception 'This program is retired, so its page is no longer watched.' using errcode = '22023';
    end if;
  end if;
  insert into public.grant_watched_pages (source_key, url, opportunity_id, owner_agency_id, interval_hours, created_by)
  values (v_source.key, v_url, (p ->> 'opportunity_id')::bigint, v_agency, coalesce((p ->> 'interval_hours')::int, v_source.check_interval_hours, 168),
          auth.uid())
  returning * into v_page;
  perform private.audit(private.platform_agency_id(), null, 'grant_watched_page.add', 'grant_watched_page', v_page.id::text, null,
    jsonb_build_object('source_key', v_page.source_key, 'url', v_page.url, 'opportunity_id', v_page.opportunity_id,
                       'owner_agency_id', v_page.owner_agency_id, 'interval_hours', v_page.interval_hours),
    auth.uid());
  return v_page.id;
end;
$$;
revoke execute on function public.grant_watched_page_add(jsonb) from public, anon, service_role;
grant execute on function public.grant_watched_page_add(jsonb) to authenticated;

-- As 20261115005020, and (m-2) active true is refused (22023) for a retired program's page, so Watch again never restarts it. The rest of
-- 005020's comment holds.
create or replace function public.grant_watched_page_set(p_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_hours numeric := case when jsonb_typeof(p -> 'interval_hours') = 'number' then (p ->> 'interval_hours')::numeric end;
  v_old public.grant_watched_pages;
  v_new public.grant_watched_pages;
begin
  if not public.is_platform_owner() then
    raise exception 'Only the platform owner can do this.' using errcode = 'GR030';
  end if;
  if jsonb_typeof(p) is distinct from 'object' or p = '{}'::jsonb
     or exists (select 1 from jsonb_object_keys(p) k where k not in ('active', 'interval_hours'))
     or (p ? 'active' and jsonb_typeof(p -> 'active') <> 'boolean')
     or (p ? 'interval_hours' and (v_hours is null or v_hours not between 24 and 720 or v_hours <> trunc(v_hours))) then
    raise exception 'A watched page changes only whether it is watched and how often, in whole hours from 24 to 720.' using errcode = '22023';
  end if;
  select * into v_old from public.grant_watched_pages w where w.id = p_id for update;
  if not found then
    raise exception 'No such watched page.' using errcode = 'P0002';
  end if;
  -- fix round 1 (m-2): grant_program_retire stopped a retired program's pages, and Watch again never restarts one
  if (p ->> 'active')::boolean
     and exists (select 1 from public.grant_program_details d where d.opportunity_id = v_old.opportunity_id and d.retired_at is not null) then
    raise exception 'This program is retired, so its page is no longer watched.' using errcode = '22023';
  end if;
  update public.grant_watched_pages w
  set active = coalesce((p ->> 'active')::boolean, w.active), interval_hours = coalesce(v_hours::int, w.interval_hours)
  where w.id = p_id
  returning * into v_new;
  perform private.audit(private.platform_agency_id(), null, 'grant_watched_page.set', 'grant_watched_page', p_id::text,
    jsonb_build_object('active', v_old.active, 'interval_hours', v_old.interval_hours),
    jsonb_build_object('active', v_new.active, 'interval_hours', v_new.interval_hours), auth.uid());
end;
$$;
revoke execute on function public.grant_watched_page_set(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_watched_page_set(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- m-2: the Sources page's reader

-- As 20261115005000, and program_retired: the page's program is retired (grant_program_details.retired_at), so the Sources page offers no
-- Watch again for it. The rest of 005000's comment holds: the platform owner reads every page, an owner or admin their agency's and the
-- public ones, each with its last check.
drop function public.grant_watch_pages();
create function public.grant_watch_pages()
returns table (id bigint, source_key text, url text, opportunity_id bigint, interval_hours int, active boolean, robots_status text,
               last_checked_at timestamptz, next_check_at timestamptz, check_fetched_at timestamptz, check_http_status int, check_read boolean,
               check_flags text[], check_error_code text, program_retired boolean)
language sql stable security definer set search_path = ''
as $$
  select w.id, w.source_key, w.url, w.opportunity_id, w.interval_hours, w.active, w.robots_status, w.last_checked_at, w.next_check_at,
         c.fetched_at, c.http_status, c.content_hash is not null, c.flags, c.error_code,
         exists (select 1 from public.grant_program_details d where d.opportunity_id = w.opportunity_id and d.retired_at is not null)
  from public.grant_watched_pages w
  left join lateral (select k.fetched_at, k.http_status, k.content_hash, k.flags, k.error_code from public.grant_source_checks k
                     where k.watched_page_id = w.id order by k.fetched_at desc, k.id desc limit 1) c on true
  where (select public.is_platform_owner())
     or (w.owner_agency_id is null and exists (select 1 from private.admin_agency_ids()))
     or w.owner_agency_id = any (array(select private.admin_agency_ids()))
  order by w.url, w.id;
$$;
revoke execute on function public.grant_watch_pages() from public, anon, service_role;
grant execute on function public.grant_watch_pages() to authenticated;

-- ---------------------------------------------------------------- m-1: a failed watch_page job

-- As 20261115005020, and (m-1) the words of a failed watch_page job depend on its page (payload watched_page_id): a program's page keeps
-- its program's status; a list of programs, or a page that cannot be found, changed nothing about any program.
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
begin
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
