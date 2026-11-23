-- Grant intelligence Phase 3 Task 49 (spec §4.6, §5.7, §15.8; milestone 3D-2, ruling 3D-2: go; task-49-carries.md): watched official pages and
-- their checks. Nothing here fetches a page: Task 50's watch_page job does, with src/lib/grants/discovery/robots.ts and watch.ts.
--  * grant_watched_pages: a page the monitor checks, under a registry source; owner_agency_id is its grant's (null for a public grant or an
--    index page). Unique on (url, coalesce(owner_agency_id, 0)), so two agencies can each watch one page for their own grant.
--  * grant_source_checks: one row per check, the hash and the flags only. No column holds the page's text (carry 4).
--  * public.grant_watched_page_add(p): the platform owner's only (GR030); the source must be approved with automation = 'allowed', and the
--    page on its site (its home page's host or an allowed host), else GR042. Audited on the platform's own agency as grant_watched_page.add.
--  * Service role: public.grant_source_check_save(p) writes a check and moves its page on to the next one.
--  * grant_jobs.kind gains watch_page (every existing value kept); private.grant_jobs_trim (20261114001800) is re-created whole and also
--    deletes checks over 180 days old.

-- ---------------------------------------------------------------- tables

create table public.grant_watched_pages (
  id bigint generated always as identity primary key,
  source_key text not null references public.grant_sources (key), -- the registry source whose terms cover the page
  url text not null check (char_length(url) <= 2000 and strpos(url, chr(92)) = 0
    and url ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:[0-9]{1,5})?([/?#][!-~]*)?$'), -- grant_knowledge_items.source_url's form
  opportunity_id bigint references public.grant_opportunities (id) on delete cascade, -- null: an index page of programs
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- the grant's (grant_watched_page_add copies it); null: public
  interval_hours int not null default 168 check (interval_hours >= 24),
  last_checked_at timestamptz,
  next_check_at timestamptz not null default now(),
  last_hash text check (last_hash ~ '^[0-9a-f]{64}$'), -- the last page read's mainTextHash
  last_status int check (last_status between 100 and 599), -- the last check's HTTP status; null before one, or when nothing answered
  robots_status text not null default 'not_checked' check (robots_status in ('allowed', 'disallowed', 'unreachable', 'not_checked')),
  consecutive_failures int not null default 0 check (consecutive_failures >= 0), -- checks in a row that read nothing
  active boolean not null default true,
  created_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index grant_watched_pages_url_key on public.grant_watched_pages (url, coalesce(owner_agency_id, 0));
create index grant_watched_pages_source_idx on public.grant_watched_pages (source_key);
create index grant_watched_pages_opportunity_idx on public.grant_watched_pages (opportunity_id);
create index grant_watched_pages_owner_agency_idx on public.grant_watched_pages (owner_agency_id);

create table public.grant_source_checks (
  id bigint generated always as identity primary key,
  watched_page_id bigint not null references public.grant_watched_pages (id) on delete cascade,
  fetched_at timestamptz not null default now(),
  http_status int check (http_status between 100 and 599), -- null: nothing answered (DNS failure) or nothing was asked (robots disallow)
  final_url text check (char_length(final_url) <= 2000 and strpos(final_url, chr(92)) = 0
    and final_url ~ '^https?://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:[0-9]{1,5})?([/?#][!-~]*)?$'), -- where the redirects ended
  content_hash text check (content_hash ~ '^[0-9a-f]{64}$'), -- mainTextHash of the page read; null: nothing was read
  changed boolean not null default false, -- content_hash differs from the page's last_hash before this check
  flags text[] not null default '{}'
    check (flags <@ array['status_word', 'date_changed', 'amount_changed', 'redirect', 'not_found', 'dns_failure', 'robots_disallow']),
  error_code text check (error_code ~ '^[A-Za-z0-9_]{1,64}$'), -- a code only, never a message: a message can quote the page
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index grant_source_checks_page_idx on public.grant_source_checks (watched_page_id, fetched_at);

create trigger set_updated_at before update on public.grant_watched_pages for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_source_checks for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- who reads

alter table public.grant_watched_pages enable row level security;
alter table public.grant_source_checks enable row level security;
revoke all on public.grant_watched_pages, public.grant_source_checks from public, anon, authenticated, service_role;
grant select on public.grant_watched_pages, public.grant_source_checks to authenticated, service_role;
-- owners and admins, as grant_sources (the Sources page lists them): a public page, of any agency; an agency's page, its own only; and a
-- page tied to a grant also needs the grant visible (spec §4: private grants stay private)
create policy grant_watched_pages_select on public.grant_watched_pages for select to authenticated
  using (((owner_agency_id is null and exists (select 1 from private.admin_agency_ids()))
          or owner_agency_id = any (array(select private.admin_agency_ids())))
         and (opportunity_id is null or exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)));
-- a check, by its page's rule
create policy grant_source_checks_select on public.grant_source_checks for select to authenticated
  using (exists (select 1 from public.grant_watched_pages w where w.id = watched_page_id));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- the platform owner's writer (GR030, GR042)

-- A page to watch. p: source_key and url (required); opportunity_id (the program's grant; omitted for an index page) and interval_hours
-- (default: the source's check_interval_hours). Any other field is refused (22023), as an address that is not a plain https one. The source
-- must be approved with automation = 'allowed' and the page on its site, its home page's host or one of its allowed hosts, "www." aside
-- (GR042): the platform owner's terms approval covers that site only. P0002 for no such grant; 23505 when the page is already watched for
-- that grant's agency. Returns the page's id.
create function public.grant_watched_page_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_source public.grant_sources;
  v_url text;
  v_host text;
  v_agency bigint;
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
    select o.owner_agency_id into v_agency from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
    if not found then
      raise exception 'No such grant.' using errcode = 'P0002';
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

-- ---------------------------------------------------------------- the monitor's writer (service role, ruling P7)

-- One check of a watched page (Task 50's watch_page job). p: watched_page_id (required); http_status, final_url, content_hash, flags (an
-- array), error_code and robots_status. Any other field is refused (22023); P0002 for no such page. The check is changed when its hash differs
-- from the page's last one. The page moves on: last checked now, the next check one interval later, its last HTTP status, robots_status when
-- given; a check that read the page (a hash) becomes its last_hash and clears the failure count, one that read nothing counts a failure. The
-- program's flag is the job's own call (public.grant_program_flag). Returns the check's id.
create function public.grant_source_check_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_page public.grant_watched_pages;
  v_hash text;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p) k where k not in (
          'watched_page_id', 'http_status', 'final_url', 'content_hash', 'flags', 'error_code', 'robots_status'))
     or (p ? 'flags' and jsonb_typeof(p -> 'flags') <> 'array') then
    raise exception 'A check takes only its page, HTTP status, final address, hash, flags, error code and robots status.' using errcode = '22023';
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
      consecutive_failures = case when v_hash is null then w.consecutive_failures + 1 else 0 end
  where w.id = v_page.id;
  return v_id;
end;
$$;
revoke execute on function public.grant_source_check_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_source_check_save(jsonb) to service_role;

-- ---------------------------------------------------------------- the job kind and the trim

-- every existing value kept (20261115000200_grants_lists.sql)
alter table public.grant_jobs drop constraint grant_jobs_kind_check;
alter table public.grant_jobs add constraint grant_jobs_kind_check check (kind in ('sync_grants_gov', 'sync_sam', 'fetch_detail', 'extract_document', 'expire_facts', 'recheck',
  'fetch_official_document', 'extract_section', 'infer_profile', 'build_brief', 'sync_awards', 'sync_ca_portal', 'watch_page'));

-- As 20261114001800, and checks of watched pages over 180 days old (spec §4.6) go too. Deletes finished jobs (done or failed) over 30 days old
-- and returns how many rows went, jobs and checks. A job set aside without an end time counts from its last change. Queued and running jobs
-- are never deleted.
create or replace function private.grant_jobs_trim() returns int
language sql security definer set search_path = ''
as $$
  with gone as (
    delete from public.grant_jobs j
    where j.status in ('done', 'failed') and coalesce(j.finished_at, j.updated_at) < now() - interval '30 days'
    returning 1),
  checks as (
    delete from public.grant_source_checks c where c.fetched_at < now() - interval '180 days'
    returning 1)
  select ((select count(*) from gone) + (select count(*) from checks))::int;
$$;
revoke execute on function private.grant_jobs_trim() from public, anon, authenticated, service_role;
