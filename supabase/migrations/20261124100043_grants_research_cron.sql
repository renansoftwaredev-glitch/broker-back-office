-- Grant intelligence Phase 3 Task 13 (spec §4.9 cron, §5.1 to §5.3, §6.7, §7.3, §9.2, §15.5; rulings T10-e, T10-f, T10-g, T5-a, T8-a, T9-e, P7):
-- award links that follow their grant, the award sync's enrich list, the freshness rule, and the daily research run.
--  * grant_award_listing_done is re-created (20261124100042) with its full body and grants: a listed_at later than now() is refused (22023);
--    the sync takes it from the database clock (the list job's start), so a pass never starts in the future (carry 1).
--  * private.grant_award_links_follow: a grant saved with a listing or a number, or whose listings or number change, has its award links
--    rebuilt at once (carry 7). Links still come only from awards of a listing's latest pass (T10-e).
--  * public.grant_award_enrich_due(p_listing, p_after, p_limit), service role (P7): the awards of the listing the NIH RePORTER or NSF Award
--    Search job adds to, each with its source: awards of NIH (or one of its institutes) when a grant holding the listing has us:hhs-nih in its
--    funder chain, of NSF when one has us:nsf; only awards with no added fields yet, after p_after, oldest id first.
--  * private.grant_freshness_days(doc_type, pursued): freshnessDays of src/lib/grants/knowledge/licence.ts (spec §7.3).
--  * grant_knowledge_item_checked is re-created (20261124100033) with its full body and grants: the next check is the item's own
--    freshness_days, else its document type's rule, a grant's own documents being pursued while the grant has an open application
--    (carry 19). A type with no rule is not checked on a schedule.
--  * private.grant_job_failed is re-created (20261124100023) with its full body and grants: a failed sync_awards job tells the client's owners
--    and admins once a day in its own words (spec §15.5).
--  * private.grant_research_daily() and pg_cron grants-research-daily at 08:00 UTC: it purges stored text whose licence no longer allows
--    storing it (an expiry passes with no update, so the text guard trigger never runs; carry 18), then, for each grant with an open
--    application, queues fetch_official_document for its program items due a check and sync_awards for each of its listings never read or
--    read over AWARD_REFRESH_DAYS (30) ago. Each job carries the client of the grant's oldest open application, which pays for a scheduled
--    refresh (spec §6.7). No global or funder item is fetched by the cron (they are fetched when a person reviews them, Task 8), and never a
--    link-only, excluded, revoked, expired or sample application item (T8-a, T9-e).

-- ---------------------------------------------------------------- carry 1: no pass starts in the future

-- As 20261124100042; new: a listed_at later than now() is refused (22023).
create or replace function public.grant_award_listing_done(p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad text;
  v_grant bigint;
begin
  if p is null or jsonb_typeof(p) <> 'object' or coalesce(p ->> 'listing', '') !~ '^[0-9]{2}\.[0-9]{3}$'
     or jsonb_typeof(p -> 'capped') is distinct from 'boolean' or p ->> 'data_origin' is null or p ->> 'retrieved_from' is null
     or jsonb_typeof(p -> 'listed_at') is distinct from 'string' then
    raise exception 'A finished listing names its listing (NN.NNN), whether it was capped, its data origin, where it was fetched from and when its list pass started.'
      using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k where k not in ('listing', 'capped', 'data_origin', 'retrieved_from', 'listed_at') limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['listed_at']);
  if (p ->> 'listed_at')::timestamptz > now() then
    raise exception 'A list pass cannot start in the future.' using errcode = '22023';
  end if;
  insert into public.grant_award_listings as l (listing, listed_at, detail_done_at, capped, data_origin, retrieved_from)
  values (p ->> 'listing', (p ->> 'listed_at')::timestamptz, now(), (p ->> 'capped')::boolean, p ->> 'data_origin', p ->> 'retrieved_from')
  on conflict (listing) do update
    set listed_at = excluded.listed_at, detail_done_at = excluded.detail_done_at, capped = excluded.capped,
        data_origin = excluded.data_origin, retrieved_from = excluded.retrieved_from;
  for v_grant in select o.id from public.grant_opportunities o where o.assistance_listings @> array[p ->> 'listing'] order by o.id loop
    perform public.grant_award_links_rebuild(v_grant);
  end loop;
end;
$$;
revoke execute on function public.grant_award_listing_done(jsonb) from public, anon, authenticated;
grant execute on function public.grant_award_listing_done(jsonb) to service_role;

-- ---------------------------------------------------------------- carry 7: links follow the grant

create function private.grant_award_links_follow() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.grant_award_links_rebuild(new.id);
  return null;
end;
$$;
revoke execute on function private.grant_award_links_follow() from public, anon, authenticated, service_role;
create trigger grant_opportunities_award_links_new after insert on public.grant_opportunities
  for each row when (new.assistance_listings <> '{}' or new.opportunity_number is not null)
  execute function private.grant_award_links_follow();
create trigger grant_opportunities_award_links after update of assistance_listings, opportunity_number on public.grant_opportunities
  for each row when (old.assistance_listings is distinct from new.assistance_listings or old.opportunity_number is distinct from new.opportunity_number)
  execute function private.grant_award_links_follow();

-- ---------------------------------------------------------------- the enrich list

create function public.grant_award_enrich_due(p_listing text, p_after bigint, p_limit int)
returns table (id bigint, award_number text, source text)
language sql stable security definer set search_path = ''
as $$
  with roots as (
    select v.source, public.grant_funder_descendants(f.id) as tree
    from (values ('nih_reporter', 'us:hhs-nih'), ('nsf_awards', 'us:nsf')) v (source, funder_key)
    join public.grant_funders f on f.funder_key = v.funder_key
    where exists (select 1 from public.grant_opportunities o
                  where o.assistance_listings @> array[p_listing] and f.id = any (public.grant_funder_chain(public.grant_funder_of(o.id))))
  )
  select a.id, a.award_number, r.source
  from roots r
  join public.grant_awards a on a.funder_id = any (r.tree)
  where a.assistance_listings @> array[p_listing] and a.enriched_from = '{}' and a.award_number is not null and a.id > coalesce(p_after, 0)
  order by a.id
  limit greatest(1, least(coalesce(p_limit, 25), 100));
$$;
revoke execute on function public.grant_award_enrich_due(text, bigint, int) from public, anon, authenticated;
grant execute on function public.grant_award_enrich_due(text, bigint, int) to service_role;

-- ---------------------------------------------------------------- carry 19: the next check from the freshness rule

-- freshnessDays of knowledge/licence.ts: days between fetches; null: not fetched on a schedule.
create function private.grant_freshness_days(p_doc_type text, p_pursued boolean) returns int
language sql immutable set search_path = ''
as $$
  select case when p_doc_type in ('nofo', 'application_guide', 'rubric', 'faq') then case when p_pursued then 7 end
              when p_doc_type in ('notice', 'policy_guide', 'guidance_page', 'reviewer_guidance', 'form_instructions') then 90
              when p_doc_type = 'regulation' then 180 end;
$$;
revoke execute on function private.grant_freshness_days(text, boolean) from public, anon, authenticated, service_role;

-- As 20261124100033; new: with no freshness_days of its own, the next check follows the item's document type (pursued: its grant has an
-- open application of an active workspace of a client not in Deleted).
create or replace function public.grant_knowledge_item_checked(p_item_id bigint, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.grant_knowledge_items i
  set last_checked_at = now(), last_check_code = p_code,
      next_check_at = now() + make_interval(days => coalesce(i.freshness_days, private.grant_freshness_days(i.doc_type, exists (
        select 1 from public.grant_applications a
        join public.grant_workspaces w on w.id = a.workspace_id
        join public.clients c on c.id = a.client_id
        where a.opportunity_id = i.opportunity_id and private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null))))
  where i.id = p_item_id;
  if not found then
    raise exception 'No such knowledge item.' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.grant_knowledge_item_checked(bigint, text) from public, anon, authenticated;
grant execute on function public.grant_knowledge_item_checked(bigint, text) to service_role;

-- ---------------------------------------------------------------- spec §15.5: a failed award sync, in words

-- As 20261124100023; new: the words of a failed sync_awards job.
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
      when 'sync_awards' then 'Award records could not be read (error ' || v_code || '). The award records already stored are kept, and the daily research run tries again.'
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

-- ---------------------------------------------------------------- the daily research run

create function private.grant_research_daily() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  -- carry 18 (T5-a M7): text a licence no longer lets us store (its term ended): the hashes, offsets and headings stay
  update public.grant_knowledge_sections s set text = null
  from public.grant_knowledge_items i
  where s.item_id = i.id and s.text is not null and not private.grant_knowledge_allows(i, 'store');
  update public.grant_knowledge_versions v set text_stored = false
  from public.grant_knowledge_items i
  where v.item_id = i.id and v.text_stored and not private.grant_knowledge_allows(i, 'store');

  for r in
    -- each grant with an open application, with the client of its oldest one (spec §6.7: that account pays for a scheduled refresh)
    with payer as (
      select distinct on (a.opportunity_id) a.opportunity_id, a.client_id, a.created_at, a.id as application_id
      from public.grant_applications a
      join public.grant_workspaces w on w.id = a.workspace_id
      join public.clients c on c.id = a.client_id
      where private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
      order by a.opportunity_id, a.created_at, a.id
    ),
    docs as (
      -- its own documents due a check: past their next check, or never fetched (never tried, or tried only before the platform owner
      -- approved the source, when no request was made); an item with no schedule that was fetched is checked by hand from then on
      select 'fetch_official_document' as kind, jsonb_build_object('item_id', i.id) as payload, p.client_id, 'fetch_doc:' || i.id as dedupe_key
      from payer p
      join public.grant_knowledge_items i on i.opportunity_id = p.opportunity_id and i.scope = 'program'
      where i.source_url is not null and i.licence_status not in ('link_only', 'excluded') and i.doc_type <> 'sample_application'
        and i.revoked_at is null and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
        and (i.next_check_at <= now()
             or (i.next_check_at is null and (i.last_checked_at is null or i.last_check_code = 'source_not_approved')))
    ),
    listings as (
      -- each listing (NN.NNN, as USAspending and grant_award_listings write one) once, under the oldest open application holding it
      select distinct on (x.listing) x.listing, p.client_id
      from payer p
      join public.grant_opportunities o on o.id = p.opportunity_id
      cross join lateral unnest(o.assistance_listings) x (listing)
      where x.listing ~ '^[0-9]{2}\.[0-9]{3}$'
      order by x.listing, p.created_at, p.application_id
    )
    select d.kind, d.payload, d.client_id, d.dedupe_key from docs d
    union all
    -- AWARD_REFRESH_DAYS: a listing's awards are read again 30 days after its last pass finished
    select 'sync_awards', jsonb_build_object('listing', l.listing, 'phase', 'list', 'n', 0), l.client_id, 'sync_awards:' || l.listing || ':list:0'
    from listings l
    left join public.grant_award_listings g on g.listing = l.listing
    where g.detail_done_at is null or g.detail_done_at < now() - interval '30 days'
  loop
    -- a job holding the key (queued or running) is returned instead, so a second run the same day adds none
    perform private.grant_job_enqueue(r.kind, r.payload, r.client_id, r.dedupe_key, now());
  end loop;
end;
$$;
revoke execute on function private.grant_research_daily() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('grants-research-daily', '0 8 * * *', 'select private.grant_research_daily()');
