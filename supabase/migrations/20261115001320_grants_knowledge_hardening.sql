-- Grant intelligence Phase 3 Task 13b: knowledge and cron hardening (rulings T13-a, T13-e; the reviews of Tasks 8, 9 and 13). Earlier
-- migrations are unchanged; each function re-created here carries its latest full body with only the change named, its security settings,
-- revokes and grants.
--  * grant_knowledge_version_save (as 20261115000700) refuses a link-only, excluded or sample item with GR032: none is ever fetched (rulings
--    T8-a, T9-e), so none has a version to save. Until now only the fetch job kept to that (Task 8 re-review O-3).
--  * grant_knowledge_item_auto (as 20261115000520) records a sample application link only, whatever its host, with no words to quote: it is
--    its applicant's work (spec §5.8 "No text is copied"; Task 9 re-review).
--  * private.grant_job_failed (as 20261115001310): a failed fetch of a shared document (fetch_official_document with no client) tells only the
--    platform agency's owners and admins (platform_settings.own_agency_id), who alone review shared items; nobody while there is none.
--  * private.grant_research_daily (as 20261115001310):
--    - a playbook is never queued, beside a sample application (spec §7.3; Task 13 re-review N-1; the table already keeps every playbook
--      without an address, so this states the rule rather than closes a path);
--    - a grant's own document with no next check is due whenever the grant has an open application. In this branch every type but a sample
--      or a playbook has a freshness rule while the grant is pursued, so no next check means it was never checked while pursued: never
--      fetched, fetched before the source was approved, or checked while the grant had no open application (Task 13 re-review concern 3);
--    - a reviewed shared item checked before the source was approved (no next check, source_not_approved) is due too (concern 2, N-2).

-- ---------------------------------------------------------------- O-3: the version writer refuses what is never fetched

-- As 20261115000700; new: a link-only, excluded or sample item is refused (GR032) before anything is written.
create or replace function public.grant_knowledge_version_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.grant_knowledge_items;
  v_store boolean;
  v_stored boolean;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'item_id', 'url_fetched', 'final_url', 'http_status', 'etag', 'last_modified', 'mime', 'bytes', 'raw_sha256', 'text_hash', 'text_status',
       'pages', 'page_starts', 'retrieved_at', 'retrieved_from', 'data_origin', 'sections'))
     or jsonb_typeof(p -> 'page_starts') is distinct from 'array'
     or (p ? 'sections' and jsonb_typeof(p -> 'sections') is distinct from 'array') then
    raise exception 'A version takes its item, fetch details, page starts and sections.' using errcode = '22023';
  end if;
  perform private.grant_source_require('official_documents');
  select * into v_item from public.grant_knowledge_items i where i.id = (p ->> 'item_id')::bigint for update;
  if not found then
    raise exception 'No such knowledge item.' using errcode = 'P0002';
  end if;
  -- rulings T8-a, T9-e: neverFetched of knowledge/licence.ts
  if v_item.licence_status in ('link_only', 'excluded') or v_item.doc_type = 'sample_application' then
    raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  v_store := private.grant_knowledge_allows(v_item, 'store');

  insert into public.grant_knowledge_versions (item_id, owner_agency_id, url_fetched, final_url, http_status, etag, last_modified, mime, bytes,
                                               raw_sha256, text_hash, text_status, text_stored, pages, page_starts, retrieved_at, retrieved_from,
                                               data_origin)
  values (v_item.id, v_item.owner_agency_id, p ->> 'url_fetched', p ->> 'final_url', (p ->> 'http_status')::int, p ->> 'etag', p ->> 'last_modified',
          p ->> 'mime', (p ->> 'bytes')::bigint, p ->> 'raw_sha256', p ->> 'text_hash', p ->> 'text_status', false, (p ->> 'pages')::int,
          array(select x::int from jsonb_array_elements_text(p -> 'page_starts') x), coalesce((p ->> 'retrieved_at')::timestamptz, now()),
          p ->> 'retrieved_from', p ->> 'data_origin')
  on conflict (item_id, text_hash) do nothing
  returning id into v_id;

  if v_id is null then
    update public.grant_knowledge_versions v
    set etag = p ->> 'etag', last_modified = p ->> 'last_modified', retrieved_at = coalesce((p ->> 'retrieved_at')::timestamptz, now())
    where v.item_id = v_item.id and v.text_hash = p ->> 'text_hash'
    returning v.id, v.text_stored into v_id, v_stored;
    if v_store and not v_stored then
      update public.grant_knowledge_sections s set text = x.text
      from jsonb_to_recordset(coalesce(p -> 'sections', '[]')) as x (section_hash text, text text)
      where s.version_id = v_id and s.section_hash = x.section_hash;
    end if;
  else
    insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, section_kind, page_from, page_to,
                                                 char_start, char_end, section_hash, text)
    select v_id, v_item.id, v_item.owner_agency_id, x.section_no, x.heading, coalesce(x.section_kind, 'other'), x.page_from, x.page_to,
           x.char_start, x.char_end, x.section_hash, case when v_store then x.text end
    from jsonb_to_recordset(coalesce(p -> 'sections', '[]')) as x (section_no int, heading text, section_kind text, page_from int, page_to int,
                                                                   char_start int, char_end int, section_hash text, text text);
  end if;
  if v_store then
    update public.grant_knowledge_versions v set text_stored = true
    where v.id = v_id and not v.text_stored and exists (select 1 from public.grant_knowledge_sections s where s.version_id = v_id and s.text is not null);
  end if;
  update public.grant_knowledge_items i set current_version_id = v_id where i.id = v_item.id;
  return v_id;
end;
$$;
revoke execute on function public.grant_knowledge_version_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_knowledge_version_save(jsonb) to service_role;

-- ---------------------------------------------------------------- a sample application enters link only

-- As 20261115000520; new: a sample application is link only on any host, with its own basis and no words to quote.
create or replace function public.grant_knowledge_item_auto(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner bigint;
  v_url text := btrim(p ->> 'source_url');
  v_host text := private.grant_knowledge_host(btrim(p ->> 'source_url'));
  v_sample boolean := p ->> 'doc_type' = 'sample_application';
  v_federal boolean;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'opportunity_id', 'source_url', 'title', 'doc_type', 'freshness_days', 'data_origin', 'retrieved_from'))
     or v_host is null or not coalesce(private.grant_knowledge_url_ok(v_url), false) then
    raise exception 'A grant''s document takes its grant, https address, title and origin.' using errcode = '22023';
  end if;
  select o.owner_agency_id into v_owner from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
  if not found then
    raise exception 'This grant was not found. Open the Grant Finder again.' using errcode = 'GR021';
  end if;
  v_federal := not coalesce(v_sample, false) and private.grant_knowledge_federal_host(v_host);

  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis,
                                            max_quote_words, evidence_label, freshness_days, data_origin, retrieved_from)
  values (v_owner, 'program', (p ->> 'opportunity_id')::bigint, coalesce(p ->> 'doc_type', 'other'), btrim(p ->> 'title'), v_url,
          case when v_federal then 'public_domain_us_gov' else 'link_only' end,
          case when v_federal then '17 U.S.C. 105; federal notice from ' || v_host
               when v_sample then 'A sample application is its applicant''s work (' || v_host || '): link only'
               else 'Not a federal work (' || v_host || '): link only' end,
          case when v_federal then null when v_sample then 0 else 30 end, 'verified', (p ->> 'freshness_days')::int, p ->> 'data_origin',
          p ->> 'retrieved_from')
  on conflict ((coalesce(owner_agency_id, 0)), source_url) where source_url is not null do nothing
  returning id into v_id;
  if v_id is null then
    select i.id into v_id from public.grant_knowledge_items i where coalesce(i.owner_agency_id, 0) = coalesce(v_owner, 0) and i.source_url = v_url;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.grant_knowledge_item_auto(jsonb) from public, anon, authenticated;
grant execute on function public.grant_knowledge_item_auto(jsonb) to service_role;

-- ---------------------------------------------------------------- a shared document's failure: the platform agency only

-- As 20261115001310; new: a public fetch_official_document job (a shared document's) tells only the platform agency's owners and admins.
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
    -- a public job: each owner or admin of a client with an active grant workspace, once a day, under their first such client; a shared
    -- document's fetch only the platform agency's (Task 13b: only the platform owner reviews shared items; none while there is no platform agency)
    perform private.grant_notify(x.client_id, array[x.u], case when x.agency_id = v_platform then v_text else v_team end,
      '/clients/' || x.client_id || '/grants/sources', v_key)
    from (select distinct on (u) u, c.id as client_id, c.agency_id
          from public.clients c
          cross join lateral unnest(private.grant_admins(c.id)) u
          where c.deleted_at is null
            and exists (select 1 from public.grant_workspaces w where w.client_id = c.id and w.status = 'active')
            and (p_job.kind <> 'fetch_official_document' or c.agency_id = v_platform)
          order by u, c.id) x
    where not exists (select 1 from public.notifications n where n.user_id = x.u and n.engine_key = v_key || ':' || x.u);
  end if;
exception when others then
  raise warning 'grant_job_failed: job % (%) not reported: %', p_job.id, p_job.kind, sqlstate;
end;
$$;
revoke execute on function private.grant_job_failed(public.grant_jobs) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the daily research run

-- As 20261115001310; new: no playbook in either branch; a grant's own document with no next check is due while its grant is pursued; a
-- reviewed shared item checked before the source was approved is due.
create or replace function private.grant_research_daily() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_docs boolean := private.grant_source_usable('official_documents');
  v_awards boolean := private.grant_source_usable('usaspending');
begin
  -- carry 18 (T5-a M7): text a licence no longer lets us store (its term ended): the hashes, offsets and headings stay
  update public.grant_knowledge_sections s set text = null
  from public.grant_knowledge_items i
  where s.item_id = i.id and s.text is not null and not private.grant_knowledge_allows(i, 'store');
  update public.grant_knowledge_versions v set text_stored = false
  from public.grant_knowledge_items i
  where v.item_id = i.id and v.text_stored and not private.grant_knowledge_allows(i, 'store');

  for r in
    -- the open applications (spec §6.7: the oldest one's client pays for a scheduled refresh of its grant)
    with open_app as (
      select a.opportunity_id, a.client_id, c.agency_id, a.created_at, a.id
      from public.grant_applications a
      join public.grant_workspaces w on w.id = a.workspace_id
      join public.clients c on c.id = a.client_id
      where private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
    ),
    docs as (
      -- a grant's own documents due a check: past their next check, or with none (never checked while the grant was pursued: never fetched,
      -- fetched before the platform owner approved the source, or checked while it had no open application); under the oldest open
      -- application whose client's agency can see the item (M-6)
      select distinct on (i.id) 'fetch_official_document' as kind, jsonb_build_object('item_id', i.id) as payload, a.client_id,
             'fetch_doc:' || i.id as dedupe_key
      from public.grant_knowledge_items i
      join open_app a on a.opportunity_id = i.opportunity_id and (i.owner_agency_id is null or i.owner_agency_id = a.agency_id)
      where v_docs and i.scope = 'program' and i.source_url is not null and i.licence_status not in ('link_only', 'excluded')
        and i.doc_type not in ('sample_application', 'playbook') and i.revoked_at is null
        and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
        and (i.next_check_at is null or i.next_check_at <= now())
      order by i.id, a.created_at, a.id
    ),
    shared as (
      -- T13-b: reviewed shared items (global, funder) past their next check, or checked before the source was approved, that may be
      -- retrieved; no client (a fetch makes no model call)
      select 'fetch_official_document' as kind, jsonb_build_object('item_id', i.id) as payload, null::bigint as client_id,
             'fetch_doc:' || i.id as dedupe_key
      from public.grant_knowledge_items i
      where v_docs and i.scope in ('global', 'funder') and i.reviewed_by is not null and i.source_url is not null
        and (i.next_check_at <= now() or (i.next_check_at is null and i.last_check_code = 'source_not_approved'))
        and i.licence_status not in ('link_only', 'excluded') and i.doc_type not in ('sample_application', 'playbook') and i.revoked_at is null
        and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
    ),
    listings as (
      -- each listing (NN.NNN, as USAspending and grant_award_listings write one) once, under the oldest open application holding it
      select distinct on (x.listing) x.listing, a.client_id
      from open_app a
      join public.grant_opportunities o on o.id = a.opportunity_id
      cross join lateral unnest(o.assistance_listings) x (listing)
      where v_awards and x.listing ~ '^[0-9]{2}\.[0-9]{3}$'
      order by x.listing, a.created_at, a.id
    )
    select d.kind, d.payload, d.client_id, d.dedupe_key from docs d
    union all
    select s.kind, s.payload, s.client_id, s.dedupe_key from shared s
    union all
    -- AWARD_REFRESH_DAYS: a listing's awards are read again 30 days after its last pass finished, once no step of a pass is still going
    select 'sync_awards', jsonb_build_object('listing', l.listing, 'phase', 'list', 'n', 0), l.client_id, 'sync_awards:' || l.listing || ':list:0'
    from listings l
    left join public.grant_award_listings g on g.listing = l.listing
    where (g.detail_done_at is null or g.detail_done_at < now() - interval '30 days')
      and not exists (select 1 from public.grant_jobs j
                      where j.kind = 'sync_awards' and j.status in ('queued', 'running') and j.payload ->> 'listing' = l.listing)
  loop
    -- a job holding the key (queued or running) is returned instead, so a second run the same day adds none
    perform private.grant_job_enqueue(r.kind, r.payload, r.client_id, r.dedupe_key, now());
  end loop;
end;
$$;
revoke execute on function private.grant_research_daily() from public, anon, authenticated, service_role;
