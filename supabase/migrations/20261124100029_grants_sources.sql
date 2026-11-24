-- Grant intelligence Phase 3 Task 3 (spec §5.4, §6 grant_sources, §20; rulings P3-13, P7): the source registry and the platform owner's terms
-- approval, which every later Phase 3 source is gated on.
--  * grant_sources: coverage gains economic_development, workforce_training, research_innovation and other (every existing value kept). New
--    nullable columns: home_url, allowed_hosts (host names the official-document fetcher may read beside .gov and .mil), terms_reviewed_at,
--    automation (allowed, manual_only, not_checked), check_interval_hours (default 168, at least 24) and created_by (no foreign key: the
--    record outlives the account). license_note is now written by a person, so it gets the sensitive-number guard (CR020).
--  * Seeded: usaspending, nih_reporter, nsf_awards (federal, official_api), ca_grants_portal (state, CA, open_data), official_documents
--    (federal, bulk_file: the eCFR API and govinfo.gov bulk data are the official CFR; Cornell LII is a fallback mirror only, P3-13), fac
--    (unavailable, "Key not set": no connector is built) and licensed_database (licensed_feed, unavailable, "No licence"). None is approved and
--    no terms page is recorded: the platform owner reads each source's terms and records the page with the approval (spec §20 item 7).
--  * public.grant_source_register(p jsonb) and public.grant_source_approve(p_key, p_terms_url, p_license_note): the platform owner's only
--    (public.is_platform_owner(), else GR030), audited on the platform's own agency as grant_source.register and grant_source.approve.
--    Register leaves approved_by, approved_at and terms_reviewed_at null; only approve sets them.
--  * private.grant_source_usable(p_key): approved, or one of the three Phase 2 sources (grants_gov, sam_listings, staff), which keep their
--    Phase 2 behaviour. private.grant_source_require(p_key) raises GR029 for later SQL; public.grant_source_usable(p_key) is the service
--    role's wrapper for the TypeScript jobs (P7).
--  * The service role's update on grant_sources narrows to a sync's state (Task 18's setSourceState columns), so nothing but approve records
--    an approval and nothing but register sets the allowed hosts.

-- ---------------------------------------------------------------- columns and checks

alter table public.grant_sources drop constraint grant_sources_coverage_check;
alter table public.grant_sources add constraint grant_sources_coverage_check check (coverage in (
  'federal', 'state', 'local', 'foundation', 'corporate', 'industry', 'economic_development', 'workforce_training', 'research_innovation', 'other'));

alter table public.grant_sources
  add column home_url text check (home_url ~ '^https://[^[:space:]]+$' and char_length(home_url) <= 2000),
  add column allowed_hosts text[] constraint grant_sources_allowed_hosts_check check (
    cardinality(allowed_hosts) between 1 and 20 and array_position(allowed_hosts, null) is null
    and array_to_string(allowed_hosts, ',') ~ '^([a-z0-9-]+\.)+[a-z]{2,}(,([a-z0-9-]+\.)+[a-z]{2,})*$'), -- host names only: no scheme, path or port
  add column terms_reviewed_at timestamptz,
  add column automation text check (automation in ('allowed', 'manual_only', 'not_checked')),
  add column check_interval_hours int default 168 check (check_interval_hours >= 24),
  add column created_by uuid; -- the platform owner who registered it; no foreign key, as approved_by

create trigger reject_sensitive_license_note before insert or update of license_note on public.grant_sources
  for each row execute function private.grant_reject_sensitive('license_note');

insert into public.grant_sources (key, name, needs_key, coverage, jurisdiction, retrieval, allowed_hosts, status, status_reason) values
  ('usaspending', 'USAspending.gov', false, 'federal', null, 'official_api', null, 'available', null),
  ('nih_reporter', 'NIH RePORTER', false, 'federal', null, 'official_api', null, 'available', null),
  ('nsf_awards', 'NSF Award Search', false, 'federal', null, 'official_api', null, 'available', null),
  ('ca_grants_portal', 'California Grants Portal', false, 'state', 'CA', 'open_data', null, 'available', null),
  ('official_documents', 'Official documents', false, 'federal', null, 'bulk_file', array['www.ecfr.gov', 'www.govinfo.gov', 'law.cornell.edu'], 'available', null),
  ('fac', 'Federal Audit Clearinghouse', true, 'federal', null, 'official_api', null, 'unavailable', 'Key not set'),
  ('licensed_database', 'Licensed grant database', false, null, null, 'licensed_feed', null, 'unavailable', 'No licence');

-- the sync's own state only (src/lib/grants/sources.ts setSourceState; tests/integration/grants/sync.test.ts puts the same columns back)
revoke update on public.grant_sources from service_role;
grant update (status, status_reason, last_error_code, last_attempt_at, last_success_at, records) on public.grant_sources to service_role;

-- ---------------------------------------------------------------- usable (GR029)

create function private.grant_source_usable(p_key text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_key in ('grants_gov', 'sam_listings', 'staff')
      or exists (select 1 from public.grant_sources s where s.key = p_key and s.approved_at is not null);
$$;
revoke execute on function private.grant_source_usable(text) from public, anon, authenticated, service_role;

create function private.grant_source_require(p_key text) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if not private.grant_source_usable(p_key) then
    raise exception 'This source has not been approved for use yet. The platform owner approves it on the Sources page.' using errcode = 'GR029';
  end if;
end;
$$;
revoke execute on function private.grant_source_require(text) from public, anon, authenticated, service_role;

create function public.grant_source_usable(p_key text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.grant_source_usable(p_key);
$$;
revoke execute on function public.grant_source_usable(text) from public, anon, authenticated;
grant execute on function public.grant_source_usable(text) to service_role;

-- ---------------------------------------------------------------- the platform owner's writers (GR030)

-- A new source, unapproved. p: key, name, retrieval (required); needs_key, coverage, jurisdiction, home_url, allowed_hosts, terms_url,
-- automation, check_interval_hours. Any other field (an approval among them) is refused (22023). Returns the key.
create function public.grant_source_register(p jsonb) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v public.grant_sources;
begin
  if not public.is_platform_owner() then
    raise exception 'Only the platform owner can do this.' using errcode = 'GR030';
  end if;
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'key', 'name', 'retrieval', 'needs_key', 'coverage', 'jurisdiction', 'home_url', 'allowed_hosts', 'terms_url', 'automation', 'check_interval_hours'))
     or (p ? 'allowed_hosts' and jsonb_typeof(p -> 'allowed_hosts') not in ('array', 'null')) then
    raise exception 'A source takes only its key, name, retrieval and settings.' using errcode = '22023';
  end if;
  insert into public.grant_sources (key, name, retrieval, needs_key, coverage, jurisdiction, home_url, allowed_hosts, terms_url, automation,
                                    check_interval_hours, created_by)
  values (p ->> 'key', p ->> 'name', p ->> 'retrieval', coalesce((p ->> 'needs_key')::boolean, false), p ->> 'coverage', p ->> 'jurisdiction',
          p ->> 'home_url',
          case when jsonb_typeof(p -> 'allowed_hosts') = 'array' then array(select jsonb_array_elements_text(p -> 'allowed_hosts')) end,
          p ->> 'terms_url', p ->> 'automation', coalesce((p ->> 'check_interval_hours')::int, 168), auth.uid())
  returning * into v;
  perform private.audit(private.platform_agency_id(), null, 'grant_source.register', 'grant_source', v.key, null,
    jsonb_build_object('name', v.name, 'retrieval', v.retrieval, 'coverage', v.coverage, 'jurisdiction', v.jurisdiction, 'home_url', v.home_url,
                       'allowed_hosts', v.allowed_hosts, 'terms_url', v.terms_url, 'automation', v.automation,
                       'check_interval_hours', v.check_interval_hours),
    auth.uid());
  return v.key;
end;
$$;
revoke execute on function public.grant_source_register(jsonb) from public, anon, service_role;
grant execute on function public.grant_source_register(jsonb) to authenticated;

-- The platform owner read the source's terms page and they allow this use: records the page, what the licence allows (optional), who and
-- when. 22023 without a terms page; P0002 for a source that does not exist.
create function public.grant_source_approve(p_key text, p_terms_url text, p_license_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.grant_sources;
  v_after public.grant_sources;
begin
  if not public.is_platform_owner() then
    raise exception 'Only the platform owner can do this.' using errcode = 'GR030';
  end if;
  if nullif(btrim(p_terms_url), '') is null then
    raise exception 'Record the terms page.' using errcode = '22023';
  end if;
  select * into v_before from public.grant_sources s where s.key = p_key for update;
  if not found then
    raise exception 'No such source.' using errcode = 'P0002';
  end if;
  update public.grant_sources s
  set terms_url = btrim(p_terms_url), license_note = nullif(btrim(p_license_note), ''), approved_by = auth.uid(), approved_at = now(),
      terms_reviewed_at = now()
  where s.key = p_key
  returning * into v_after;
  perform private.audit(private.platform_agency_id(), null, 'grant_source.approve', 'grant_source', p_key,
    jsonb_build_object('terms_url', v_before.terms_url, 'license_note', v_before.license_note, 'approved_at', v_before.approved_at),
    jsonb_build_object('terms_url', v_after.terms_url, 'license_note', v_after.license_note, 'approved_at', v_after.approved_at),
    auth.uid());
end;
$$;
revoke execute on function public.grant_source_approve(text, text, text) from public, anon, service_role;
grant execute on function public.grant_source_approve(text, text, text) to authenticated;
