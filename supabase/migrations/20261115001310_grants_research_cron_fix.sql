-- Grant intelligence Phase 3 Task 13, fix round 1 (task-13-review.md; rulings T13-b, T13-c, T13-d). 20261115001300 is unchanged; each
-- function re-created here carries its full body, its security settings, revokes and grants.
--  * I-1: private.grant_research_daily queues no award sync while USAspending is not usable, and no document fetch while official documents
--    is not usable (grant_source_usable): an unapproved source is a setup step for the platform owner, not a failure to tell clients about.
--  * T13-b (spec §4.9 wins over the brief): it also fetches reviewed shared items (global and funder scope) past their next check that may be
--    retrieved (not link only, excluded, revoked, expired or a sample application), with no client: a fetch makes no model call, so spec §6.7's
--    charge does not apply, and grant_jobs takes a public job.
--  * T13-c: private.grant_freshness_days takes the item's scope; a grant's own document (program scope) of a type with no rule is re-checked
--    weekly, as a NOFO (freshnessDays of knowledge/licence.ts, the same cases tested on both sides).
--  * M-1: grant_knowledge_item_checked sets no next check for source_not_approved (nothing was fetched), so the item is due once approved.
--  * M-2: no new pass of a listing while a sync_awards job of that listing is queued or running.
--  * M-5: private.grant_job_failed says a failed enrich step's own words (the NIH or NSF additions), under its own once-a-day key.
--  * M-6: a program item's payer is the oldest open application whose client's agency can see the item.
--  * M-8: a change of a grant's funder_code rebuilds its award links too.

-- ---------------------------------------------------------------- M-8: links follow the grant's funder

drop trigger grant_opportunities_award_links on public.grant_opportunities;
create trigger grant_opportunities_award_links after update of assistance_listings, opportunity_number, funder_code on public.grant_opportunities
  for each row when (old.assistance_listings is distinct from new.assistance_listings or old.opportunity_number is distinct from new.opportunity_number
                     or old.funder_code is distinct from new.funder_code)
  execute function private.grant_award_links_follow();

-- ---------------------------------------------------------------- T13-c, M-1: the next check

-- freshnessDays of knowledge/licence.ts: days between fetches; null: not fetched on a schedule. A grant's own document (program scope) of a
-- type with no rule is weekly, as a NOFO; a sample application or a playbook is never fetched (spec §7.3).
create function private.grant_freshness_days(p_doc_type text, p_pursued boolean, p_scope text) returns int
language sql immutable set search_path = ''
as $$
  select case when p_doc_type in ('nofo', 'application_guide', 'rubric', 'faq') then case when p_pursued then 7 end
              when p_doc_type in ('notice', 'policy_guide', 'guidance_page', 'reviewer_guidance', 'form_instructions') then 90
              when p_doc_type = 'regulation' then 180
              when p_scope = 'program' and p_doc_type not in ('sample_application', 'playbook') then 7 end;
$$;
revoke execute on function private.grant_freshness_days(text, boolean, text) from public, anon, authenticated, service_role;

-- As 20261115001300; new: the rule takes the item's scope, and a check before the source was approved (source_not_approved: nothing was
-- fetched) sets no next check.
create or replace function public.grant_knowledge_item_checked(p_item_id bigint, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.grant_knowledge_items i
  set last_checked_at = now(), last_check_code = p_code,
      next_check_at = case when p_code = 'source_not_approved' then null
                           else now() + make_interval(days => coalesce(i.freshness_days, private.grant_freshness_days(i.doc_type, exists (
                             select 1 from public.grant_applications a
                             join public.grant_workspaces w on w.id = a.workspace_id
                             join public.clients c on c.id = a.client_id
                             where a.opportunity_id = i.opportunity_id and private.grant_stage_open(a.stage) and w.status = 'active'
                               and c.deleted_at is null), i.scope))) end
  where i.id = p_item_id;
  if not found then
    raise exception 'No such knowledge item.' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.grant_knowledge_item_checked(bigint, text) from public, anon, authenticated;
grant execute on function public.grant_knowledge_item_checked(bigint, text) to service_role;

drop function private.grant_freshness_days(text, boolean);

-- ---------------------------------------------------------------- M-5: an enrich failure in its own words

-- As 20261115001300; new: a failed sync_awards job of the enrich phase tells of the NIH or NSF additions, under its own once-a-day key.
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

-- ---------------------------------------------------------------- I-1, T13-b, M-2, M-6: the daily research run

-- As 20261115001300; new: each branch only while its source is usable (I-1), the due shared items (T13-b), a program item's payer among the
-- open applications whose client's agency can see it (M-6), and no new pass of a listing whose pass is still going (M-2).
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
      -- a grant's own documents due a check: past their next check, or never fetched (never tried, or tried only before the platform owner
      -- approved the source, when no request was made); under the oldest open application whose client's agency can see the item (M-6)
      select distinct on (i.id) 'fetch_official_document' as kind, jsonb_build_object('item_id', i.id) as payload, a.client_id,
             'fetch_doc:' || i.id as dedupe_key
      from public.grant_knowledge_items i
      join open_app a on a.opportunity_id = i.opportunity_id and (i.owner_agency_id is null or i.owner_agency_id = a.agency_id)
      where v_docs and i.scope = 'program' and i.source_url is not null and i.licence_status not in ('link_only', 'excluded')
        and i.doc_type <> 'sample_application' and i.revoked_at is null and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
        and (i.next_check_at <= now()
             or (i.next_check_at is null and (i.last_checked_at is null or i.last_check_code = 'source_not_approved')))
      order by i.id, a.created_at, a.id
    ),
    shared as (
      -- T13-b: reviewed shared items (global, funder) past their next check that may be retrieved; no client (a fetch makes no model call)
      select 'fetch_official_document' as kind, jsonb_build_object('item_id', i.id) as payload, null::bigint as client_id,
             'fetch_doc:' || i.id as dedupe_key
      from public.grant_knowledge_items i
      where v_docs and i.scope in ('global', 'funder') and i.next_check_at <= now() and i.reviewed_by is not null and i.source_url is not null
        and i.licence_status not in ('link_only', 'excluded') and i.doc_type <> 'sample_application' and i.revoked_at is null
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
