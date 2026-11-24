-- Grant intelligence Phase 3 Task 50 fix round 1 (task-50-review.md; rulings T50-b, T50-c, M-1 to M-4). 20261124100158 is unchanged.
--  * T50-c: grant_watched_pages gains robots_hold_until, the time before which nothing is asked of the page's host: a robots file that did not
--    answer holds it 24 hours, or for its Retry-After (a 429 or a 5xx) as given, up to 30 days. The watch_page job sends it with the check;
--    grant_source_check_save keeps it on the page (capped at 30 days; a check without one leaves it as it was); private.grant_watch_due skips
--    every page of a host while one of its pages holds it, in every process (it replaces 005000's 24-hour test on the check's error code).
--  * public.grant_source_check_save (005000) is re-created whole: robots_hold_until; M-1: a notice says "The Grant Finder shows it as
--    Unverified." only for an open or upcoming program (grantStatus shows a closed one Closed), else "Its check is due now."; M-2: a retired
--    program (grant_program_details.retired_at) gets no flag and no notice, while its check is still recorded; M-4: while the program's
--    status_word flag is open, page_status_words adds the newly said words to those it holds.
--  * private.grant_watch_due (005000) is re-created whole with the stored hold.
--  * public.grant_coverage_sources (005000) is re-created whole: M-3: a last check refused by the source's terms (blocked_terms) leaves the
--    source Manual, as a robots disallow does.

alter table public.grant_watched_pages add column robots_hold_until timestamptz; -- null: no hold

-- ---------------------------------------------------------------- the monitor's writer, and the program's flag and notice

-- As 20261124100158, and robots_hold_until, the true notice words, retired programs and the added-up status words (see the top of this file).
-- One check of a watched page (the watch_page job). p: watched_page_id (required); http_status, final_url, content_hash, dates_hash,
-- amounts_hash, status_words (an array), flags (an array), error_code, robots_status and robots_hold_until. Any other field is refused (22023),
-- as content_hash without all three of dates_hash, amounts_hash and status_words or one of them without it; P0002 for no such page; 22007 for a
-- hold that is not a time. The check is changed when its hash differs from the page's last one. The page moves on: last checked now, the next
-- check one interval later, its last HTTP status, robots_status and robots_hold_until (at most 30 days ahead) when given; a check that read the
-- page becomes its last_hash and fingerprint (status words sorted and distinct) and clears the failure count, one that read nothing counts a
-- failure. A check with flags on a program's page flags the program (grant_program_flag: down only) and tells people once per change, unless
-- the program is retired. Returns the check's id.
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
  returning id, flags into v_id, v_flags;
  update public.grant_watched_pages w
  set last_checked_at = now(), next_check_at = now() + make_interval(hours => w.interval_hours), last_status = (p ->> 'http_status')::int,
      last_hash = coalesce(v_hash, w.last_hash), robots_status = coalesce(p ->> 'robots_status', w.robots_status),
      robots_hold_until = case when p ? 'robots_hold_until' then least((p ->> 'robots_hold_until')::timestamptz, now() + interval '30 days')
                               else w.robots_hold_until end,
      last_dates_hash = case when v_hash is null then w.last_dates_hash else p ->> 'dates_hash' end,
      last_amounts_hash = case when v_hash is null then w.last_amounts_hash else p ->> 'amounts_hash' end,
      last_status_words = case when v_hash is null then w.last_status_words
                               else array(select distinct s from jsonb_array_elements_text(p -> 'status_words') s order by 1) end,
      consecutive_failures = case when v_hash is null then w.consecutive_failures + 1 else 0 end
  where w.id = v_page.id;

  -- Task 50: the program moves down only (its re-check now), in the same transaction as the check, so a retried job cannot lose it
  if v_page.opportunity_id is null or cardinality(v_flags) = 0 then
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

-- ---------------------------------------------------------------- the hourly schedule (carries 3, 8 and 11)

-- As 20261124100158, and (T50-c) the stored hold. Queues one watch_page job (dedupe key watch_page:<id>) for each host's due page, the one due
-- longest, and returns how many it queued.
create or replace function private.grant_watch_due() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_n int := 0;
begin
  for v_id in
    select d.id from (
      select distinct on (private.grant_page_host(w.url)) w.id, w.next_check_at
      from public.grant_watched_pages w
      join public.grant_sources s on s.key = w.source_key and s.approved_at is not null and s.automation = 'allowed'
      where w.active and w.next_check_at <= now()
        -- one page of a host at a time: none while a check of one of its pages waits or runs
        and not exists (select 1 from public.grant_jobs j join public.grant_watched_pages x on x.id::text = j.payload ->> 'watched_page_id'
                        where j.kind = 'watch_page' and j.status in ('queued', 'running') and private.grant_page_host(x.url) = private.grant_page_host(w.url))
        -- a host whose robots file did not answer is left alone until its hold ends (24 hours, or its Retry-After up to 30 days)
        and not exists (select 1 from public.grant_watched_pages x
                        where x.robots_hold_until > now() and private.grant_page_host(x.url) = private.grant_page_host(w.url))
      order by private.grant_page_host(w.url), w.next_check_at, w.id) d
    order by d.next_check_at, d.id
    limit 500
  loop
    perform private.grant_job_enqueue('watch_page', jsonb_build_object('watched_page_id', v_id), null, 'watch_page:' || v_id, null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.grant_watch_due() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the coverage report's Watched column (carry 6)

-- As 20261124100158, and (M-3) a last check refused by the source's terms (blocked_terms) leaves the source Manual, as a robots disallow does. A
-- source is checked automatically when it is a connector whose last successful sync is within 72 hours (ruling T46-a), or when the last check of
-- its active watched pages read the page, without a redirect, within 14 days (spec §12.5): it is left out of Manual and Failing, so the report
-- reads it as Watched (Known - Manual - Failing). An approved source that is not available counts as Failing, as does one whose last page check
-- read nothing or redirected, unless its robots file or its terms forbade the read (or the site asked for more time between requests than the
-- monitor waits): that source is checked by people, so Manual. Manual is every other known source.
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
             or coalesce(c.content_hash is not null and not 'redirect' = any (c.flags) and c.fetched_at > now() - interval '14 days', false) as checked,
           coalesce(c.fetched_at is not null and (c.content_hash is null and coalesce(c.error_code, '') not in ('robots_disallow', 'crawl_delay_too_long', 'blocked_terms')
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
