-- Grant intelligence Phase 3 Task 48a (gate-3d-review.md; ruling G3D-d, with T50-a to T50-e): the fixes Gate 3D's milestone review found across
-- Tasks 43a to 50. Every function below is re-created whole from its newest body (named above it), with its security, empty search path,
-- revokes and grants; private.grant_watch_due (20261115005010) is unchanged: it already queues active pages only.
--  * I-1: public.grant_watched_page_set (new; the platform owner's, GR030; audited as grant_watched_page.set) stops, starts and spaces out a
--    page from the Sources page; public.grant_program_retire stops the retired program's pages.
--  * M-2: public.grant_watched_page_add refuses a public grant's page (22023): only a staff program is flagged, queued and told of. In
--    public.grant_source_check_save, a list of programs (no grant) whose content changed tells the platform agency's owners, once per change.
--  * M-4: private.grant_job_failed tells only the platform agency's owners of a failed watch_page job, in its own words.
--  * M-1: public.grant_brief_save compares the services risk the build read (p.services) with what the grant may cover now, and saves a brief
--    whose risk changed while it was built, then marks it stale (ruling T42c-d: paid work is never thrown away).
--  * M-5: public.grant_coverage_sources reads a page check only while its source's automation is allowed, so a source whose terms turned manual
--    only is Manual at once.
--  * Noted: in public.grant_source_check_save, a robots_hold_until of null leaves the page's hold as it was, as its comment says.

-- ---------------------------------------------------------------- I-1, M-2: the platform owner's writers (GR030)

-- As 20261115004900, and (M-2) a grant that is not a staff program is refused: "A public grant is checked by its own source's sync. Watch a
-- program staff verified, or a list of programs." (22023), since grantStatus, the queue and the notices read a public grant through its own
-- sync. The rest of 004900's comment holds: GR030, GR042, 22023 for another shape or address, P0002 for no such grant, 23505 for a page
-- watched already; audited as grant_watched_page.add. Returns the page's id.
create or replace function public.grant_watched_page_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_source public.grant_sources;
  v_url text;
  v_host text;
  v_agency bigint;
  v_grant_source text;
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
    select o.owner_agency_id, o.source_key into v_agency, v_grant_source from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
    if not found then
      raise exception 'No such grant.' using errcode = 'P0002';
    end if;
    -- M-2: only a staff program is flagged, queued and told of from its page (grantStatus reads a public grant's own sync)
    if v_grant_source is distinct from 'staff' then
      raise exception 'A public grant is checked by its own source''s sync. Watch a program staff verified, or a list of programs.' using errcode = '22023';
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

-- I-1: stops, starts or spaces out a watched page (the Sources page's Stop watching and Watch again). p: active (true or false) and
-- interval_hours (whole hours, 24 to 720: a day to 30 days), at least one; any other field or value is refused (22023). The platform owner's
-- only (GR030), as grant_watched_page_add; P0002 for no such page. Audited on the platform's own agency as grant_watched_page.set, with both
-- values before and after. A stopped page is never queued (private.grant_watch_due reads active) and the watch_page job skips it.
create function public.grant_watched_page_set(p_id bigint, p jsonb) returns void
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

-- ---------------------------------------------------------------- I-1: a retired program's pages stop

-- As 20261115004300, and the retired program's watched pages are set inactive, so its page is no longer fetched (005010 M-2 already skips its
-- flag and notice).
create or replace function public.grant_program_retire(p_opportunity_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_opportunities;
  v_new public.grant_opportunities;
  v_me uuid := (select auth.uid());
begin
  select * into v_old from public.grant_opportunities o where o.id = p_opportunity_id for update;
  if not found or v_old.source_key <> 'staff' or not private.is_agency_member(v_old.owner_agency_id) then
    raise exception 'grant not found' using errcode = '42501';
  end if;
  if nullif(btrim(p_reason), '') is null or char_length(btrim(p_reason)) > 1000 then
    raise exception 'Say why it ended: the page''s words, or where its address now leads.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_program_details d where d.opportunity_id = p_opportunity_id and d.retired_at is not null) then
    raise exception 'This program is retired already.' using errcode = '22023';
  end if;
  perform private.grant_program_words_check(v_old.owner_agency_id, '{}', array[p_reason]);

  insert into public.grant_program_details as d (opportunity_id, retired_at, retired_reason) values (p_opportunity_id, now(), btrim(p_reason))
  on conflict (opportunity_id) do update set retired_at = excluded.retired_at, retired_reason = excluded.retired_reason;
  v_new := v_old;
  v_new.source_status := 'closed';
  v_new.content_hash := private.grant_opportunity_hash(v_new);
  update public.grant_opportunities o set source_status = 'closed', content_hash = v_new.content_hash, recheck_due = null where o.id = p_opportunity_id;
  if v_old.source_status <> 'closed' then
    insert into public.grant_opportunity_changes (opportunity_id, fields, before, after)
    values (p_opportunity_id, array['source_status'], jsonb_build_object('source_status', v_old.source_status), '{"source_status": "closed"}');
  end if;
  insert into public.grant_program_verifications (owner_agency_id, opportunity_id, candidate_id, status_set, verified_by)
  values (v_old.owner_agency_id, p_opportunity_id,
          (select min(c.id) from public.grant_program_candidates c where c.opportunity_id = p_opportunity_id), 'retired', v_me);
  -- Task 48a (I-1): a retired program's pages are no longer fetched
  update public.grant_watched_pages w set active = false where w.opportunity_id = p_opportunity_id and w.active;
  perform private.audit(v_old.owner_agency_id, null, 'grant_program.retire', 'grant_opportunity', p_opportunity_id::text,
    jsonb_build_object('source_status', v_old.source_status), jsonb_build_object('source_status', 'closed', 'reason', btrim(p_reason)), v_me);
end;
$$;
revoke execute on function public.grant_program_retire(bigint, text) from public, anon, service_role;
grant execute on function public.grant_program_retire(bigint, text) to authenticated;

-- ---------------------------------------------------------------- M-4: a failed watch_page job

-- As 20261115004510, and (M-4) a failed watch_page job tells only the platform agency's owners (v_owner_only, as a California sync that is not
-- approved): only the platform owner adds and stops a watched page, and the page may be another agency's private program's. Its words say
-- what happens next and where to look.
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
  -- M-1: a setup step, the platform owner's (GR030); Task 48a (M-4): a watched page, which only the platform owner adds and stops
  v_owner_only boolean := (p_job.kind = 'sync_ca_portal' and v_code = 'source_not_approved') or p_job.kind = 'watch_page';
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
      when 'watch_page' then 'An official page could not be checked (error ' || v_code || '). Its program keeps its status; the page is checked again at its next interval. See Sources, Watched pages.'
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

-- ---------------------------------------------------------------- M-1: the services risk the build read, compared at the save

-- As 20261115004350, and (M-1) p.services, the ServicesRisk the build read (assembleBrief) or null: when the program's quote and vendor rules
-- under private.grant_may_cover_services now differ, the brief is saved and marked stale with "What we sell or the program's buying rules
-- changed while it was built.", its reason joined with the others in one sentence. A p without services compares none.
create or replace function public.grant_brief_save(p_brief_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_claims jsonb := coalesce(p -> 'claims', '[]');
  v_notes jsonb := coalesce(p -> 'section_notes', '{}');
  v_ids jsonb;
  v_bad text;
  v_numbers jsonb := nullif(p -> 'award_numbers', 'null'::jsonb);
  v_live jsonb;
  v_awards boolean;
  v_facts boolean;
  v_funds boolean;
  v_funder boolean;
  v_services boolean;
  v_parts text[];
  v_reason text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'claims', 'section_notes', 'dropped', 'recommendation_proposed', 'recommendation_cap', 'facts_used', 'awards_used', 'missing_keys',
       'professional_points', 'prompt_version', 'schema_version', 'research_run_id', 'award_numbers', 'funder_id', 'services'))
     or jsonb_typeof(coalesce(v_numbers, '{}')) <> 'object'
     or jsonb_typeof(coalesce(p -> 'funder_id', 'null')) not in ('number', 'null')
     or jsonb_typeof(coalesce(p -> 'services', 'null')) not in ('object', 'null')
     or jsonb_typeof(v_claims) <> 'array' or jsonb_typeof(v_notes) <> 'object'
     or jsonb_typeof(p -> 'dropped') is distinct from 'number' or p ->> 'recommendation_cap' is null
     or jsonb_typeof(coalesce(p -> 'facts_used', '[]')) <> 'array' or jsonb_typeof(coalesce(p -> 'awards_used', '[]')) <> 'array'
     or exists (select 1 from unnest(array['missing_keys', 'professional_points']) k
                where jsonb_typeof(coalesce(p -> k, '[]')) <> 'array'
                   or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p -> k) = 'array' then p -> k else '[]' end) x
                              where jsonb_typeof(x) <> 'string'))
     or exists (select 1 from jsonb_array_elements(v_claims) e
                where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'key') is distinct from 'string'
                   or coalesce(e ->> 'origin', '') not in ('code', 'model') or jsonb_typeof(coalesce(e -> 'refs', '[]')) <> 'array'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(e) = 'object' then e else '{}' end) k where k not in (
                        'key', 'section', 'claim_type', 'text', 'origin', 'confidence', 'computed', 'needed_fact_key', 'needed_doc_kind', 'needed_other',
                        'needs', 'refs')))
     or (select count(*) <> count(distinct e ->> 'key') from jsonb_array_elements(v_claims) e)
     or exists (select 1 from jsonb_array_elements(v_claims) e
                cross join jsonb_array_elements(case when jsonb_typeof(e -> 'refs') = 'array' then e -> 'refs' else '[]' end) r
                where jsonb_typeof(r) <> 'object'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(r) = 'object' then r else '{}' end) k
                              where k not in ('kind', 'id', 'quote', 'char_start', 'char_end'))
                   or jsonb_typeof(r -> 'id') is distinct from case when r ->> 'kind' = 'claim' then 'string' else 'number' end
                   or (r ->> 'kind' = 'claim' and (r ->> 'id' = e ->> 'key'
                                                   or not exists (select 1 from jsonb_array_elements(v_claims) o where o ->> 'key' = r ->> 'id'))))
     -- each of the twelve sections has claims or a note saying why it has none, never both
     or exists (select 1 from jsonb_each(v_notes) n
                -- BRIEF_SECTIONS (claims.ts)
                where n.key not in ('eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation')
                   or coalesce(n.value #>> '{}', '') not in ('no_supported_claims', 'all_claims_dropped', 'inputs_missing') or jsonb_typeof(n.value) <> 'string'
                   or exists (select 1 from jsonb_array_elements(v_claims) e where e ->> 'section' = n.key))
     or (select count(distinct e ->> 'section') from jsonb_array_elements(v_claims) e) + (select count(*) from jsonb_object_keys(v_notes)) <> 12 then
    raise exception 'A brief saves its claims with their sources, a reason for each section with none, and its dropped count and cap.'
      using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_claims) e where private.grant_banned_words(e ->> 'text') or private.grant_banned_words(e ->> 'needed_other'))
     or private.grant_banned_words(v_notes::text) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;

  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built is saved, once.' using errcode = '22023';
  end if;

  -- each claim takes its id first, so a claim reference is written with the id of the key it names
  v_ids := (select coalesce(jsonb_object_agg(s.k, nextval(pg_get_serial_sequence('public.grant_brief_claims', 'id'))), '{}')
            from (select e ->> 'key' as k from jsonb_array_elements(v_claims) with ordinality x (e, o) order by o) s);
  insert into public.grant_brief_claims (id, client_id, workspace_id, brief_id, section, position, claim_type, text, origin, confidence, computed,
                                         needed_fact_key, needed_doc_kind, needed_other, needs)
  overriding system value
  select (v_ids ->> (x.e ->> 'key'))::bigint, v_brief.client_id, v_brief.workspace_id, v_brief.id, x.e ->> 'section',
         (row_number() over (partition by x.e ->> 'section' order by x.o) - 1)::int, x.e ->> 'claim_type', x.e ->> 'text', x.e ->> 'origin',
         x.e ->> 'confidence', nullif(x.e -> 'computed', 'null'::jsonb), x.e ->> 'needed_fact_key', x.e ->> 'needed_doc_kind', x.e ->> 'needed_other',
         coalesce(x.e ->> 'needs', 'none')
  from jsonb_array_elements(v_claims) with ordinality x (e, o);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id,
                                             award_id, section_id, ref_claim_id, program_id, quote, char_start, char_end)
  select v_brief.client_id, v_brief.workspace_id, v_brief.id, (v_ids ->> (x.e ->> 'key'))::bigint, r ->> 'kind',
         case when r ->> 'kind' = 'fact' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'finding' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'requirement' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'profile_item' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'award' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'section' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'claim' then (v_ids ->> (r ->> 'id'))::bigint end, case when r ->> 'kind' = 'program' then (r ->> 'id')::bigint end,
         r ->> 'quote', (r ->> 'char_start')::int, (r ->> 'char_end')::int
  from jsonb_array_elements(v_claims) with ordinality x (e, o)
  cross join jsonb_array_elements(coalesce(x.e -> 'refs', '[]')) r;

  -- the first stored claim that does not fit its label, as the brief's agency reads the research; Task 42d: with the numbers the build read
  select x.reason into v_bad
  from (select c.id, private.grant_claim_valid(to_jsonb(c) || jsonb_build_object('award_numbers', v_numbers),
                 coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from public.grant_brief_claim_refs r where r.claim_id = c.id), '[]'),
                 (select k.agency_id from public.clients k where k.id = v_brief.client_id)) as reason
        from public.grant_brief_claims c where c.brief_id = v_brief.id) x
  where x.reason is not null
  order by x.id
  limit 1;
  if v_bad is not null then
    raise exception 'A statement''s sources do not fit its label (%).', v_bad using errcode = '23514';
  end if;

  update public.grant_strategy_briefs b
  set status = 'ready', built_at = now(), section_notes = v_notes, dropped = (p ->> 'dropped')::int,
      recommendation_proposed = p ->> 'recommendation_proposed', recommendation_cap = p ->> 'recommendation_cap',
      facts_used = coalesce(p -> 'facts_used', '[]'), awards_used = coalesce(p -> 'awards_used', '[]'),
      missing_keys = array(select jsonb_array_elements_text(coalesce(p -> 'missing_keys', '[]'))),
      professional_points = coalesce(p -> 'professional_points', '[]'), prompt_version = p ->> 'prompt_version',
      schema_version = p ->> 'schema_version', research_run_id = (p ->> 'research_run_id')::bigint, draft_claims = '{}'
  where b.id = v_brief.id
  returning b.* into v_brief;
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = v_brief.application_id and b.id <> v_brief.id and b.status in ('ready', 'stale');
  -- Task 42d (Minor 5): the paid work is kept, and the brief says it is out of date when the linked records changed while it was built. Fix
  -- round 1 (M-1): or when a newer value of a fact a code or model claim cites was confirmed while it ran (grant_claim_valid leaves that to here)
  v_live := case when v_numbers is not null then public.grant_award_pattern_numbers(v_brief.opportunity_id) end;
  v_awards := exists (select 1 from unnest(array['award_ids', 'm', 'capped', 'listings', 'fiscal_years', 'kinds']) k
                      where v_numbers is not null and v_numbers -> k is distinct from v_live -> k);
  v_facts := exists (select 1 from public.grant_brief_claims c join public.grant_brief_claim_refs r on r.claim_id = c.id
                     join public.grant_facts f on f.id = r.fact_id
                     where c.brief_id = v_brief.id and c.claim_type = 'verified_fact' and c.origin in ('code', 'model') and f.field_key is not null
                       and not (f.id = any (private.grant_known_fact_ids(
                         (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.grant_facts x where x.workspace_id = v_brief.workspace_id), current_date))));
  -- Task 43a fix round 1 (M-2, ruling T42c-d): or when the program's details and the brief disagree on funds (code writes the funds risk exactly
  -- when the details it read said funds are limited), so they changed while it was built
  v_funds := exists (select 1 from public.grant_program_details d where d.opportunity_id = v_brief.opportunity_id and d.funds_limited)
             is distinct from exists (select 1 from public.grant_brief_claim_refs r where r.brief_id = v_brief.id and r.kind = 'program');
  -- Task 43b (ruling T43a-e): or when the grant's funder (its AI-use rule and research are read through it) is not the one the build read
  v_funder := p ? 'funder_id' and (p ->> 'funder_id')::bigint is distinct from public.grant_funder_of(v_brief.opportunity_id);
  -- Task 48a (M-1, ruling T42c-d): or when the services risk the build read (p.services: the program's quote and vendor rules while the grant may
  -- cover what the agency sells, else null) is not what private.grant_may_cover_services and the program's details give now. Its federal part
  -- comes from the funder and the research, which the checks above compare.
  v_services := p ? 'services' and nullif(p -> 'services', 'null'::jsonb) - 'federal' is distinct from (
    select jsonb_build_object('quotesRequired', d.quotes_required, 'approvedProvider', d.approved_provider_required)
    from public.grant_program_details d
    where d.opportunity_id = v_brief.opportunity_id
      and private.grant_may_cover_services(v_brief.opportunity_id, (select c.agency_id from public.clients c where c.id = v_brief.client_id)));
  v_parts := array_remove(array[case when v_awards then 'the award records linked to this grant' end, case when v_facts then 'a fact it cites' end,
                                case when v_funds then 'what the program says about its funds' end, case when v_funder then 'the grant''s funder' end,
                                case when v_services then 'what we sell or the program''s buying rules' end], null);
  v_reason := case cardinality(v_parts) when 0 then null when 1 then v_parts[1]
                   else array_to_string(v_parts[1:cardinality(v_parts) - 1], ', ') || ' and ' || v_parts[cardinality(v_parts)] end;
  v_reason := upper(left(v_reason, 1)) || substr(v_reason, 2) || ' changed while it was built.';
  if v_reason is null then
    perform private.grant_brief_ready_notify(v_brief, v_brief.requested_by);
  else
    -- fix round 1 (I-3): one notice to each person, the requester and the workspace's assigned staff, with one story and who acts; no "ready"
    perform public.grant_briefs_mark_stale(array[v_brief.id], v_reason);
    perform private.grant_notify(v_brief.client_id,
      array_append(array(select s.user_id from public.grant_workspace_staff s join public.grant_workspaces w on w.id = s.workspace_id
                         where s.workspace_id = v_brief.workspace_id and w.status = 'active'), v_brief.requested_by),
      'The strategy brief for ' || (select left(btrim(o.title), 100) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
        || ' was built, but it is already out of date: ' || lower(left(v_reason, 1)) || substr(v_reason, 2, char_length(v_reason) - 2)
        || '. Build it again on the Strategy page before it is approved.',
      '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_stale_at_save:' || v_brief.id);
  end if;
end;
$$;
revoke execute on function public.grant_brief_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_brief_save(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- M-2 and the noted item: the monitor's writer

-- As 20261115005010 (its comment holds), and: (M-2) a list of programs (no grant) whose content changed (its hash differs from the last read)
-- tells the platform agency's owners "The list of programs at <url> changed. Check it for new programs and add each as a program lead.",
-- opening Sources, once per change (one unread notice per page, as a program's); (noted) a robots_hold_until of null leaves the hold as it was.
create or replace function public.grant_source_check_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_page public.grant_watched_pages;
  v_hash text;
  v_id bigint;
  v_flags text[];
  v_details public.grant_program_details;
  v_words text[];
  v_grant public.grant_opportunities;
  v_verifier uuid;
  v_changed boolean;
  v_platform bigint;
begin
  if jsonb_typeof(p) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p) k where k not in (
          'watched_page_id', 'http_status', 'final_url', 'content_hash', 'dates_hash', 'amounts_hash', 'status_words', 'flags', 'error_code',
          'robots_status', 'robots_hold_until'))
     or (p ? 'flags' and jsonb_typeof(p -> 'flags') <> 'array')
     or (p ? 'status_words' and jsonb_typeof(p -> 'status_words') <> 'array') then
    raise exception 'A check takes only its page, HTTP status, final address, hash and fingerprint, flags, error code, robots status and robots hold.'
      using errcode = '22023';
  end if;
  if num_nonnulls(p ->> 'content_hash', p ->> 'dates_hash', p ->> 'amounts_hash', p -> 'status_words') not in (0, 4) then
    raise exception 'A page read gives its hash and its fingerprint together.' using errcode = '22023';
  end if;
  select * into v_page from public.grant_watched_pages w where w.id = (p ->> 'watched_page_id')::bigint for update;
  if not found then
    raise exception 'No such watched page.' using errcode = 'P0002';
  end if;
  v_hash := p ->> 'content_hash';
  insert into public.grant_source_checks (watched_page_id, http_status, final_url, content_hash, changed, flags, error_code)
  values (v_page.id, (p ->> 'http_status')::int, p ->> 'final_url', v_hash, coalesce(v_hash <> v_page.last_hash, false),
          array(select distinct f from jsonb_array_elements_text(coalesce(p -> 'flags', '[]')) f order by 1), p ->> 'error_code')
  returning id, flags, changed into v_id, v_flags, v_changed;
  update public.grant_watched_pages w
  set last_checked_at = now(), next_check_at = now() + make_interval(hours => w.interval_hours), last_status = (p ->> 'http_status')::int,
      last_hash = coalesce(v_hash, w.last_hash), robots_status = coalesce(p ->> 'robots_status', w.robots_status),
      robots_hold_until = case when p ->> 'robots_hold_until' is not null then least((p ->> 'robots_hold_until')::timestamptz, now() + interval '30 days')
                               else w.robots_hold_until end,
      last_dates_hash = case when v_hash is null then w.last_dates_hash else p ->> 'dates_hash' end,
      last_amounts_hash = case when v_hash is null then w.last_amounts_hash else p ->> 'amounts_hash' end,
      last_status_words = case when v_hash is null then w.last_status_words
                               else array(select distinct s from jsonb_array_elements_text(p -> 'status_words') s order by 1) end,
      consecutive_failures = case when v_hash is null then w.consecutive_failures + 1 else 0 end
  where w.id = v_page.id;

  if v_page.opportunity_id is null then
    -- Task 48a (M-2): a list of programs whose content changed tells the platform agency's owners, who add the new programs as leads; one unread
    -- notice per page, as a program's (a first read is no change)
    if v_changed then
      v_platform := private.platform_agency_id();
      delete from public.notifications n where n.engine_key like 'grant_watch_list:' || v_page.id || ':%' and n.read_at is null;
      perform private.grant_review_notify(v_platform,
        array(select m.user_id from public.agency_members m where m.agency_id = v_platform and m.role = 'owner' order by m.created_at, m.id),
        'The list of programs at ' || case when char_length(v_page.url) > 150 then left(v_page.url, 149) || '…' else v_page.url end
          || ' changed. Check it for new programs and add each as a program lead.',
        '/sources', 'grant_watch_list:' || v_page.id || ':' || v_id);
    end if;
    return v_id;
  end if;
  -- Task 50: the program moves down only (its re-check now), in the same transaction as the check, so a retried job cannot lose it
  if cardinality(v_flags) = 0 then
    return v_id;
  end if;
  select * into v_details from public.grant_program_details d where d.opportunity_id = v_page.opportunity_id;
  if v_details.retired_at is not null then
    return v_id; -- M-2: a retired program is in no queue: nothing to flag, nobody to tell
  end if;
  perform public.grant_program_flag(v_page.opportunity_id, v_flags);
  -- the status words the page says now that its last read did not (with no earlier read, every one: as changeFlags)
  v_words := array(select distinct s from jsonb_array_elements_text(coalesce(p -> 'status_words', '[]')) s
                   where not s = any (coalesce(v_page.last_status_words, '{}')) order by 1);
  if 'status_word' = any (v_flags) then
    -- M-4: while the status flag is still open, the words it was raised for still stand beside the new ones
    update public.grant_program_details d
    set page_status_words = array(select distinct s from unnest(v_words || case when 'status_word' = any (coalesce(v_details.flags, '{}'))
                                                                                 then coalesce(v_details.page_status_words, '{}') else '{}' end) s order by 1)
    where d.opportunity_id = v_page.opportunity_id;
  end if;
  if not (v_flags && array['status_word', 'date_changed', 'amount_changed'] or not v_flags <@ coalesce(v_details.flags, '{}')) then
    return v_id; -- the same page still gone, unreachable or disallowed: its program holds the flag already, so nobody is told again
  end if;
  select * into v_grant from public.grant_opportunities o where o.id = v_page.opportunity_id;
  select v.verified_by into v_verifier from public.grant_program_verifications v where v.opportunity_id = v_grant.id
  order by v.verified_at desc, v.id desc limit 1;
  delete from public.notifications n where n.engine_key like 'grant_watch:' || v_grant.id || ':%' and n.read_at is null;
  perform private.grant_review_notify(v_grant.owner_agency_id, array_append(private.grant_agency_admins(v_grant.owner_agency_id), v_verifier),
    'The official page of ' || left(btrim(v_grant.title), 90) || case
      when 'status_word' = any (v_flags) and cardinality(v_words) > 0 then ' now says "' || array_to_string(v_words, '", "') || '"'
      when v_flags && array['date_changed', 'amount_changed', 'redirect'] then ' changed'
      when 'robots_disallow' = any (v_flags) then ' can no longer be checked automatically'
      else ' could not be read' end
      -- M-1: grantStatus shows an open or upcoming program Unverified once its re-check is due; a closed one stays Closed
      || case when v_grant.source_status in ('open', 'upcoming') then '. The Grant Finder shows it as Unverified.' else '. Its check is due now.' end
      || ' Check the official page again; an owner or admin then approves it on Review.',
    '/programs/grant/' || v_grant.id, 'grant_watch:' || v_grant.id || ':' || v_id);
  return v_id;
end;
$$;
revoke execute on function public.grant_source_check_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_source_check_save(jsonb) to service_role;

-- ---------------------------------------------------------------- M-5: the coverage report's Watched column

-- As 20261115005010 (its comment holds), and (M-5) a page check counts, as read or as failed, only while its source's automation is allowed: a
-- source whose terms turned manual only is checked by people, so it is Manual at once, whatever its last check found.
create or replace function public.grant_coverage_sources(p_state text)
returns table (coverage text, known int, manual int, failing int)
language sql stable security definer set search_path = ''
as $$
  select s.coverage, count(*)::int,
         (count(*) filter (where s.status = 'available' and not s.checked and not s.check_failed))::int,
         (count(*) filter (where s.status <> 'available' or (not s.checked and s.check_failed)))::int
  from (
    select s.coverage, s.status,
           (s.retrieval in ('official_api', 'open_data', 'bulk_file', 'licensed_feed') and coalesce(s.last_success_at > now() - interval '72 hours', false))
             or coalesce(s.automation = 'allowed' and c.content_hash is not null and not 'redirect' = any (c.flags) and c.fetched_at > now() - interval '14 days',
                         false) as checked,
           coalesce(s.automation = 'allowed' and c.fetched_at is not null
                    and (c.content_hash is null and coalesce(c.error_code, '') not in ('robots_disallow', 'crawl_delay_too_long', 'blocked_terms')
                         or 'redirect' = any (c.flags)), false) as check_failed
    from public.grant_sources s
    left join lateral (select k.content_hash, k.flags, k.fetched_at, k.error_code
                       from public.grant_watched_pages w join public.grant_source_checks k on k.watched_page_id = w.id
                       where w.source_key = s.key and w.active
                       order by k.fetched_at desc, k.id desc limit 1) c on true
    where (select private.is_any_agency_member()) and s.jurisdiction = p_state and s.coverage is not null and s.approved_at is not null) s
  group by s.coverage
  order by s.coverage;
$$;
revoke execute on function public.grant_coverage_sources(text) from public, anon, service_role;
grant execute on function public.grant_coverage_sources(text) to authenticated;
