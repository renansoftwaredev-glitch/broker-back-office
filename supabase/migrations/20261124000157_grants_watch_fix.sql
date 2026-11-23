-- Grant intelligence Phase 3 Task 49 fix round 1 (ruling T49-a; spec §5.7 rule 5): the monitor compares a page with its last read through a
-- stored fingerprint, never its text. src/lib/grants/discovery/watch.ts watchFingerprint gives it.
--  * grant_watched_pages gains last_dates_hash and last_amounts_hash (SHA-256 hex of the last read's sorted, distinct dates and dollar amounts)
--    and last_status_words (the four status words found on it). All three are set together with last_hash, or none is. No column holds text.
--  * public.grant_source_check_save (20261124000156) is re-created whole: a check that read the page (content_hash) also gives dates_hash,
--    amounts_hash and status_words, and one that read nothing gives none of them (22023); the page keeps them as it keeps last_hash.

alter table public.grant_watched_pages
  add column last_dates_hash text check (last_dates_hash ~ '^[0-9a-f]{64}$'),
  add column last_amounts_hash text check (last_amounts_hash ~ '^[0-9a-f]{64}$'),
  add column last_status_words text[] constraint grant_watched_pages_last_status_words_check
    check (last_status_words <@ array['closed', 'funds exhausted', 'paused', 'now open']), -- WATCH_STATUS_WORDS
  add constraint grant_watched_pages_fingerprint_check check (num_nulls(last_hash, last_dates_hash, last_amounts_hash, last_status_words) in (0, 4));

-- As 20261124000156, and the fingerprint. One check of a watched page (Task 50's watch_page job). p: watched_page_id (required); http_status,
-- final_url, content_hash, dates_hash, amounts_hash, status_words (an array), flags (an array), error_code and robots_status. Any other field
-- is refused (22023), as content_hash without all three of dates_hash, amounts_hash and status_words or one of them without it; P0002 for no
-- such page. The check is changed when its hash differs from the page's last one. The page moves on: last checked now, the next check one
-- interval later, its last HTTP status, robots_status when given; a check that read the page becomes its last_hash and fingerprint (status
-- words sorted and distinct) and clears the failure count, one that read nothing counts a failure. The program's flag is the job's own call
-- (public.grant_program_flag). Returns the check's id.
create or replace function public.grant_source_check_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_page public.grant_watched_pages;
  v_hash text;
  v_id bigint;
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
  returning id into v_id;
  update public.grant_watched_pages w
  set last_checked_at = now(), next_check_at = now() + make_interval(hours => w.interval_hours), last_status = (p ->> 'http_status')::int,
      last_hash = coalesce(v_hash, w.last_hash), robots_status = coalesce(p ->> 'robots_status', w.robots_status),
      last_dates_hash = case when v_hash is null then w.last_dates_hash else p ->> 'dates_hash' end,
      last_amounts_hash = case when v_hash is null then w.last_amounts_hash else p ->> 'amounts_hash' end,
      last_status_words = case when v_hash is null then w.last_status_words
                               else array(select distinct s from jsonb_array_elements_text(p -> 'status_words') s order by 1) end,
      consecutive_failures = case when v_hash is null then w.consecutive_failures + 1 else 0 end
  where w.id = v_page.id;
  return v_id;
end;
$$;
revoke execute on function public.grant_source_check_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_source_check_save(jsonb) to service_role;
