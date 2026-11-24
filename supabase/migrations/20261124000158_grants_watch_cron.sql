-- Grant intelligence Phase 3 Task 50 (spec §5.7, §12.5, §15.8, §16.1; milestone 3D-2; task-50-carries.md): the watched pages' schedule, the
-- Sources page's reader, the program's flag and notice, and the coverage report's Watched column. src/lib/grants/jobs/watch-page.ts is the job.
--  * grant_program_details gains page_status_words: the status words a watched page newly said when it last flagged its program, for the
--    Programs to verify queue ("The page now says ..."). Staff read it by the details' own rule; it is never the page's text.
--  * public.grant_source_check_save (20261124000157) is re-created whole: a check with flags on a program's page also flags the program
--    (public.grant_program_flag, Task 43a: down only) in the same transaction, and tells its last verifier and its agency's owners and admins
--    once per change (carry 5): a content flag (status_word, date_changed, amount_changed) is always news; any other flag only when the program
--    does not hold it open already. A person holds one unread notice per program (Task 44 I-1); one he read stays.
--  * public.grant_watch_pages(): the watched pages with each one's last check, for the Sources page (carry 10). The platform owner reads every
--    page (he adds them, for any agency's grant); an owner or admin reads his agency's and the public ones, as the table's policy; nobody else.
--  * private.grant_watch_due() and pg_cron grants-watch-hourly at 20 past every hour (carries 3 and 8): queues watch_page for the due, active
--    pages of approved sources with automation allowed, at most one page per host ("www." aside) per run and none while a check of that host
--    waits or runs, and none for 24 hours after the host's robots file did not answer (a 5xx or a 429: complete disallow, carry 11).
--  * public.grant_coverage_sources (20261124000152) is re-created whole (carry 6): a source whose last page check read its page within 14 days
--    (spec §12.5) is checked automatically, as a connector synced within 72 hours already is, so the report reads it as Watched; one whose last
--    check failed or redirected is Failing; one whose robots file forbids it (or asks for more than the monitor can wait) stays Manual.

-- ---------------------------------------------------------------- what the page newly said

alter table public.grant_program_details
  add column page_status_words text[] constraint grant_program_details_page_status_words_check
    check (page_status_words <@ array['closed', 'funds exhausted', 'paused', 'now open']); -- WATCH_STATUS_WORDS

-- ---------------------------------------------------------------- the monitor's writer, and the program's flag and notice

-- As 20261124000157, and (Task 50) the program's flag and notice. One check of a watched page (the watch_page job). p: watched_page_id
-- (required); http_status, final_url, content_hash, dates_hash, amounts_hash, status_words (an array), flags (an array), error_code and
-- robots_status. Any other field is refused (22023), as content_hash without all three of dates_hash, amounts_hash and status_words or one of
-- them without it; P0002 for no such page. The check is changed when its hash differs from the page's last one. The page moves on: last
-- checked now, the next check one interval later, its last HTTP status, robots_status when given; a check that read the page becomes its
-- last_hash and fingerprint (status words sorted and distinct) and clears the failure count, one that read nothing counts a failure. A check
-- with flags on a program's page flags the program (grant_program_flag: down only) and tells people once per change (see the top of this file).
-- Returns the check's id.
create or replace function public.grant_source_check_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_page public.grant_watched_pages;
  v_hash text;
  v_id bigint;
  v_flags text[];
  v_open text[];
  v_words text[];
  v_grant public.grant_opportunities;
  v_verifier uuid;
begin
  if jsonb_typeof(p) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p) k where k not in (
          'watched_page_id', 'http_status', 'final_url', 'content_hash', 'dates_hash', 'amounts_hash', 'status_words', 'flags', 'error_code',
          'robots_status'))
     or (p ? 'flags' and jsonb_typeof(p -> 'flags') <> 'array')
     or (p ? 'status_words' and jsonb_typeof(p -> 'status_words') <> 'array') then
    raise exception 'A check takes only its page, HTTP status, final address, hash and fingerprint, flags, error code and robots status.'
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
      last_dates_hash = case when v_hash is null then w.last_dates_hash else p ->> 'dates_hash' end,
      last_amounts_hash = case when v_hash is null then w.last_amounts_hash else p ->> 'amounts_hash' end,
      last_status_words = case when v_hash is null then w.last_status_words
                               else array(select distinct s from jsonb_array_elements_text(p -> 'status_words') s order by 1) end,
      consecutive_failures = case when v_hash is null then w.consecutive_failures + 1 else 0 end
  where w.id = v_page.id;

  -- Task 50: the program moves down only (its re-check now: Unverified), in the same transaction as the check, so a retried job cannot lose it
  if v_page.opportunity_id is null or cardinality(v_flags) = 0 then
    return v_id;
  end if;
  v_open := (select d.flags from public.grant_program_details d where d.opportunity_id = v_page.opportunity_id);
  perform public.grant_program_flag(v_page.opportunity_id, v_flags);
  -- the status words the page says now that its last read did not (with no earlier read, every one: as changeFlags)
  v_words := array(select distinct s from jsonb_array_elements_text(coalesce(p -> 'status_words', '[]')) s
                   where not s = any (coalesce(v_page.last_status_words, '{}')) order by 1);
  if 'status_word' = any (v_flags) then
    update public.grant_program_details d set page_status_words = v_words where d.opportunity_id = v_page.opportunity_id;
  end if;
  if not (v_flags && array['status_word', 'date_changed', 'amount_changed'] or not v_flags <@ coalesce(v_open, '{}')) then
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
      || '. The Grant Finder shows it as Unverified. Check the official page again; an owner or admin then approves it on Review.',
    '/programs/grant/' || v_grant.id, 'grant_watch:' || v_grant.id || ':' || v_id);
  return v_id;
end;
$$;
revoke execute on function public.grant_source_check_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_source_check_save(jsonb) to service_role;

-- ---------------------------------------------------------------- the Sources page's reader (carry 10)

-- Each watched page the caller may see, with its last check (none: nulls; check_read: it read the page). The platform owner sees every page;
-- an owner or admin his agency's and the public ones, as grant_watched_pages' select policy (a page's agency is its grant's, copied by
-- grant_watched_page_add, so the grant is visible to the same people); anyone else none. No page text exists to show.
create function public.grant_watch_pages()
returns table (id bigint, source_key text, url text, opportunity_id bigint, interval_hours int, active boolean, robots_status text,
               last_checked_at timestamptz, next_check_at timestamptz, check_fetched_at timestamptz, check_http_status int, check_read boolean,
               check_flags text[], check_error_code text)
language sql stable security definer set search_path = ''
as $$
  select w.id, w.source_key, w.url, w.opportunity_id, w.interval_hours, w.active, w.robots_status, w.last_checked_at, w.next_check_at,
         c.fetched_at, c.http_status, c.content_hash is not null, c.flags, c.error_code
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

-- ---------------------------------------------------------------- the hourly schedule (carries 3, 8 and 11)

-- Queues one watch_page job (dedupe key watch_page:<id>) for each host's due page, the one due longest, and returns how many it queued.
create function private.grant_watch_due() returns int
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
        -- a host whose robots file did not answer is left alone for 24 hours (the job's own cache holds a longer Retry-After)
        and not exists (select 1 from public.grant_source_checks c join public.grant_watched_pages x on x.id = c.watched_page_id
                        where c.error_code = 'robots_unreachable' and c.fetched_at > now() - interval '24 hours'
                          and private.grant_page_host(x.url) = private.grant_page_host(w.url))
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

-- Scheduling a name that exists replaces its schedule. A page of a source whose approval or automation was withdrawn is never queued.
select cron.schedule('grants-watch-hourly', '20 * * * *', 'select private.grant_watch_due()');

-- ---------------------------------------------------------------- the coverage report's Watched column (carry 6)

-- As 20261124000152, and (Task 50) a source's watched pages. A source is checked automatically when it is a connector whose last successful sync
-- is within 72 hours (ruling T46-a), or when the last check of its active watched pages read the page, without a redirect, within 14 days
-- (spec §12.5): it is left out of Manual and Failing, so the report reads it as Watched (Known - Manual - Failing). An approved source that is not
-- available counts as Failing, as does one whose last page check read nothing or redirected, unless its robots file forbade the read (or asked
-- for more time between requests than the monitor waits): that source is checked by people, so Manual. Manual is every other known source.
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
           coalesce(c.fetched_at is not null and (c.content_hash is null and coalesce(c.error_code, '') not in ('robots_disallow', 'crawl_delay_too_long')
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
