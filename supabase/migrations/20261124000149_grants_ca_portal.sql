-- Grant intelligence Phase 3 Task 45 (spec §4.9, §5.6; rulings T45-a, T45-b; task-45-carries.md): the California Grants Portal connector.
--  * grant_opportunities_status_check is re-created with every branch it had plus ca_grants_portal: active, closed and forecasted (the
--    portal's own words, recorded live on 2026-11-22, LIVE CHECK 6).
--  * private.grant_opportunity_closed (as 20261124000015, one change): a California grant's active reads as posted, so it is closed at its
--    deadline as a posted grant is, as grantStatus and closedOn read it (readsAsPosted in src/lib/grants/status.ts).
--  * public.grant_program_details_set (service role, ruling T45-a): a public grant's program details, from the sync. It writes only the keys
--    p holds (deadline_kind, coverage; a key left out keeps its value), again and again without a change when nothing changed, and never a
--    flag, a re-check, a retirement or the grant's status: a California record is a public record under the 72-hour rule, not a staff program.
--  * private.grant_job_failed (as 20261124000046, one change): a failed sync_ca_portal job says its own words.
--  * pg_cron grants-ca-portal-daily at 09:30 UTC queues sync_ca_portal from offset 0 only while the source is approved (grant_source_usable):
--    an unapproved source is a setup step for the platform owner, not a failure to tell anyone about.

-- ---------------------------------------------------------------- the status check

alter table public.grant_opportunities drop constraint grant_opportunities_status_check;
alter table public.grant_opportunities add constraint grant_opportunities_status_check check (case source_key
    when 'grants_gov' then source_status in ('forecasted', 'posted', 'closed', 'archived')
    when 'sam_listings' then source_status in ('active', 'inactive')
    when 'staff' then source_status in ('open', 'upcoming', 'closed')
    when 'ca_grants_portal' then source_status in ('active', 'closed', 'forecasted')
    else char_length(source_status) between 1 and 50 end);

-- ---------------------------------------------------------------- closed, as GR006 reads it

-- True only when the record is certainly closed at p_now (GR006), by Task 14's rule (src/lib/grants/status.ts grantStatus and
-- effectiveDeadline): a program listing never is; archived, past its archive date (New York) or closed at the source is; a posted or open
-- one (or a California Grants Portal one that is active, Task 45) is closed at its deadline instant, the agency's approved review's stated
-- deadline for this version first, then close_at (stated or a cited source default); with the time unknown, only once the close date has
-- ended in Pacific/Pago_Pago, the latest US zone. Anything else (forecasted, upcoming, no close date, a status not known) is not certainly closed.
create or replace function private.grant_opportunity_closed(p_opportunity_id bigint, p_agency_id bigint, p_now timestamptz) returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when o.record_type = 'program' then false
    when o.source_status = 'archived' or o.archive_date <= (p_now at time zone 'America/New_York')::date then true
    when o.source_status = 'closed' then true
    when o.source_status not in ('posted', 'open') and not (o.source_key = 'ca_grants_portal' and o.source_status = 'active') then false
    when r.deadline_at is not null then p_now >= r.deadline_at
    when o.close_time_basis <> 'unknown' and o.close_at is not null then p_now >= o.close_at
    when o.close_date is not null then p_now >= ((o.close_date + 1)::timestamp at time zone 'Pacific/Pago_Pago')
    else false end
  from public.grant_opportunities o
  left join public.grant_requirement_reviews r
    on r.opportunity_id = o.id and r.owner_agency_id = p_agency_id and r.content_hash = o.content_hash and r.approved_at is not null
  where o.id = p_opportunity_id;
$$;
revoke execute on function private.grant_opportunity_closed(bigint, bigint, timestamptz) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- ruling T45-a: a public grant's program details

-- Writes the program details of a public grant (no owning agency) from its source's own fields. p: deadline_kind and coverage only (22023
-- for any other key); a key p leaves out keeps its stored value, and a call that changes nothing writes nothing (updated_at stays). Never a
-- flag, a re-check, a retirement or the grant's status, and never a staff program's (22023): those are grant_program_verify's and
-- grant_program_flag's. P0002 when there is no such grant; 23514 for a value the table's checks refuse.
create function public.grant_program_details_set(p_opportunity_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad text;
  v_public boolean;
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
  select o.owner_agency_id is null into v_public from public.grant_opportunities o where o.id = p_opportunity_id for update;
  if not found then
    raise exception 'No such grant.' using errcode = 'P0002';
  end if;
  if not v_public then
    raise exception 'A staff program''s details are written by its verification.' using errcode = '22023';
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

-- ---------------------------------------------------------------- a failed California sync, in its own words

-- As 20261124000046; new: the words of a failed sync_ca_portal job (the source itself is shown failing by the sync, sourceFailed).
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
          order by u, c.id) x
    where not exists (select 1 from public.notifications n where n.user_id = x.u and n.engine_key = v_key || ':' || x.u);
  end if;
exception when others then
  raise warning 'grant_job_failed: job % (%) not reported: %', p_job.id, p_job.kind, sqlstate;
end;
$$;
revoke execute on function private.grant_job_failed(public.grant_jobs) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the daily schedule (UTC)

-- Scheduling a name that exists replaces its schedule. The where clause queues nothing while the platform owner has not approved the source.
select cron.schedule('grants-ca-portal-daily', '30 9 * * *',
  $$select private.grant_job_enqueue('sync_ca_portal', '{"offset":0}', null, 'sync_ca_portal:'||current_date, now()) where private.grant_source_usable('ca_grants_portal')$$);
