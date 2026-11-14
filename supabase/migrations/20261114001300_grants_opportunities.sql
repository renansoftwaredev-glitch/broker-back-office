-- Grant intelligence Task 13 (spec §4.4, §6, §8; F2, F4, R2): the grant data every later Phase 2 task reads and writes.
--  * grant_sources: Grants.gov, SAM.gov Assistance Listings and staff entry. Owners and admins read it; only the service role writes it
--    (its sync state). The default close time stays null until the source's own official instructions are cited (F2, Task 15).
--  * grant_opportunities: one row per source record. Public rows (owner_agency_id null) come from the worker; any agency member reads them.
--    Staff-entered rows belong to one agency, which alone reads them, and wait for an owner's or admin's review.
--    - data_origin live, simulated or fixture (F4): only live is ever verified (check), and only the seed scripts write fixture
--      (app.grants_seed = 'on' in their transaction, else GR008).
--    - Deadlines (F2): close_at is set exactly when the time is stated or a cited source default; close_tz is an IANA name
--      (private.grant_tz_valid), needed whenever close_at is set, and close_at falls on close_date in it. An instant without its
--      offset is refused (22023) by every writer, never read in the session's zone.
--    - content_hash is the database's own, over the normalized fields (private.grant_opportunity_fields) and data_origin; a new hash
--      voids a requirement review.
--  * grant_opportunity_changes: one row per upsert that changed a field: the names, and the values before and after.
--  * grant_requirements: hard and adjustable rules. Source-field rules (applicant codes, cost sharing, award range) are rebuilt by
--    private.grant_requirements_rebuild and are approved by construction; staff rules are the agency's and pending until an owner or
--    admin approves or rejects each one (grant_requirement_decide).
--  * grant_requirement_reviews: the completeness review (R2), one per agency, record and version, with the funder's stated deadline and
--    its citation (F2). Approval needs a source read, no missing sources and resolved eligibility text (GR007), no pending staff rule of
--    the agency on the record (GR012), and the record's current version (GR013).
--  * public.grant_opportunity_upsert: the worker's only writer (service role, ruling P7). A field the worker leaves out keeps its value,
--    unless the data origin changes: then the whole row is replaced (ruling T13-k).
--  * grant_opportunity_add_staff, grant_opportunity_review (GR004), grant_requirement_add, grant_requirement_decide (GR004),
--    grant_requirement_review_save and grant_requirement_review_approve (GR004, GR007, GR012, GR013): signed-in members, each checking
--    the caller's agency and role, each audited.

-- ---------------------------------------------------------------- the zone check

-- True for an IANA zone name Postgres knows (UTC, or Area/Location such as America/New_York); false for an abbreviation (PST), a POSIX
-- rule (EST5EDT, +05) or a name that does not exist. Immutable for the check constraints: a zone, once known, stays known.
create function private.grant_tz_valid(p_tz text) returns boolean
language plpgsql immutable set search_path = ''
as $$
begin
  if p_tz !~ '^(UTC|[A-Z][A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$' then
    return false;
  end if;
  perform now() at time zone p_tz;
  return true;
exception when invalid_parameter_value then
  return false;
end;
$$;
revoke execute on function private.grant_tz_valid(text) from public, anon, authenticated, service_role;
-- a check constraint runs as the writer, and the service role writes grant_sources (its sync state) directly
grant execute on function private.grant_tz_valid(text) to service_role;

-- 22023 when one of p's p_keys is an instant without its offset (Z or +hh:mm), which Postgres would read in the session's zone
create function private.grant_instants_check(p jsonb, p_keys text[]) returns void
language plpgsql immutable set search_path = ''
as $$
begin
  if exists (select 1 from unnest(p_keys) k where jsonb_typeof(p -> k) = 'string' and p ->> k !~ '(Z|[+-][0-9]{2}:[0-9]{2})$') then
    raise exception 'A time needs its offset (Z or +hh:mm).' using errcode = '22023';
  end if;
end;
$$;
revoke execute on function private.grant_instants_check(jsonb, text[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- tables

create table public.grant_sources (
  key text primary key check (key ~ '^[a-z][a-z_]{1,39}$'),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  needs_key boolean not null default false,
  coverage text check (coverage in ('federal', 'state', 'local', 'foundation', 'corporate', 'industry')), -- null: it varies by record (staff)
  jurisdiction text check (jurisdiction ~ '^[A-Z]{2}$'), -- a state code, or null
  retrieval text not null check (retrieval in ('official_api', 'open_data', 'bulk_file', 'watched_page', 'licensed_feed', 'staff_entry')),
  terms_url text check (terms_url ~ '^https://[^[:space:]]+$' and char_length(terms_url) <= 2000),
  license_note text check (char_length(license_note) <= 2000),
  approved_by uuid, -- the owner or admin who recorded that the terms allow this use; no foreign key: the record outlives the account
  approved_at timestamptz,
  backend text check (backend in ('legacy', 'simpler')), -- Grants.gov only
  default_close_time time,
  default_close_tz text check (default_close_tz is null or private.grant_tz_valid(default_close_tz)),
  default_close_citation_url text check (default_close_citation_url ~ '^https://[^[:space:]]+$' and char_length(default_close_citation_url) <= 2000),
  status text not null default 'available' check (status in ('available', 'unavailable', 'failing')),
  status_reason text check (char_length(status_reason) <= 500),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error_code text check (char_length(last_error_code) <= 100),
  records int not null default 0 check (records >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- a default close time is used only with its zone and the citation of the source's own instructions (F2)
  constraint grant_sources_default_close_check check (num_nulls(default_close_time, default_close_tz, default_close_citation_url) in (0, 3)),
  constraint grant_sources_approved_check check ((approved_by is null) = (approved_at is null))
);

insert into public.grant_sources (key, name, needs_key, coverage, retrieval, terms_url, backend) values
  ('grants_gov', 'Grants.gov', false, 'federal', 'official_api', 'https://www.grants.gov/api', 'legacy'),
  ('sam_listings', 'SAM.gov Assistance Listings', true, 'federal', 'official_api', null, null),
  ('staff', 'Staff-entered', false, null, 'staff_entry', null, null);

create table public.grant_opportunities (
  id bigint generated always as identity primary key,
  source_key text not null references public.grant_sources (key),
  source_id text not null check (char_length(source_id) between 1 and 200),
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- null: a public record
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  retrieved_from text check (char_length(retrieved_from) <= 500), -- the origin the record was fetched from (staff: the official page's)
  record_type text not null default 'opportunity' check (record_type in ('opportunity', 'program')),
  backend text check (backend in ('legacy', 'simpler')),
  opportunity_number text check (char_length(opportunity_number) <= 200),
  simpler_id text check (char_length(simpler_id) <= 200),
  title text not null check (char_length(btrim(title)) between 1 and 1000),
  funder_name text check (char_length(funder_name) <= 500),
  funder_code text check (char_length(funder_code) <= 100),
  official_url text not null check (official_url ~ '^https://[^[:space:]]+$' and char_length(official_url) <= 2000),
  additional_info_url text check (additional_info_url ~ '^https://[^[:space:]]+$' and char_length(additional_info_url) <= 2000),
  instruments text[] not null default '{}'
    check (instruments <@ array['grant', 'cooperative_agreement', 'procurement_contract', 'loan', 'direct_payment', 'insurance', 'other']),
  is_grant boolean generated always as (instruments && array['grant', 'cooperative_agreement']) stored,
  source_status text not null, -- as the source states it (constraint below)
  open_date date,
  close_date date,
  close_date_text text, -- the source's own deadline words, unchanged
  rolling boolean not null default false,
  archive_date date,
  close_at timestamptz,
  close_tz text check (close_tz is null or private.grant_tz_valid(close_tz)),
  close_time_basis text not null default 'unknown' check (close_time_basis in ('stated', 'source_default', 'unknown')),
  award_floor_cents bigint check (award_floor_cents >= 0),
  award_ceiling_cents bigint check (award_ceiling_cents >= 0),
  total_funding_cents bigint check (total_funding_cents >= 0),
  expected_awards int check (expected_awards >= 0),
  cost_sharing boolean, -- null: not stated
  applicant_codes text[] not null default '{}', -- Grants.gov two-digit codes (spec §5.1)
  eligibility_text text,
  locations text[], -- state codes; null: not stated
  assistance_listings text[] not null default '{}',
  description text,
  activities text,
  submission_text text,
  attachments jsonb not null default '[]' check (jsonb_typeof(attachments) = 'array'), -- name, url, mime, size
  raw jsonb check (octet_length(raw::text) <= 200000), -- RAW_MAX_BYTES; the mapper caps it first
  content_hash text not null,
  source_updated_at timestamptz,
  retrieved_at timestamptz not null default now(),
  detail_retrieved_at timestamptz,
  last_verified_at timestamptz,
  review_state text check (review_state in ('pending', 'approved', 'rejected')), -- staff rows only
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text check (char_length(review_note) <= 2000),
  recheck_due timestamptz,
  created_by uuid, -- no foreign key, as above
  search tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(funder_name, '')), 'B')
    || setweight(to_tsvector('english', coalesce(description, '')), 'C')) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_opportunities_source_key unique (source_key, source_id),
  -- F4: simulated and fixture records are never verified
  constraint grant_opportunities_verified_check check (last_verified_at is null or data_origin = 'live'),
  -- F2: an instant exactly when the time is stated or a cited source default, and then always its zone
  constraint grant_opportunities_deadline_check check ((close_at is not null) = (close_time_basis <> 'unknown')),
  constraint grant_opportunities_zone_check check (close_time_basis = 'unknown' or close_tz is not null),
  -- the deadline falls on the close date in its zone (a zone that does not exist fails its own check)
  constraint grant_opportunities_close_day_check check (close_at is null or close_date is null or close_tz is null
                                                        or not private.grant_tz_valid(close_tz)
                                                        or (close_at at time zone close_tz)::date = close_date),
  -- a staff-entered record is an agency's and is reviewed; a source's record is public and is not
  constraint grant_opportunities_staff_check check ((source_key = 'staff') = (owner_agency_id is not null)
                                                    and (source_key = 'staff') = (review_state is not null)),
  constraint grant_opportunities_status_check check (case source_key
    when 'grants_gov' then source_status in ('forecasted', 'posted', 'closed', 'archived')
    when 'sam_listings' then source_status in ('active', 'inactive')
    when 'staff' then source_status in ('open', 'upcoming', 'closed')
    else char_length(source_status) between 1 and 50 end)
);
create index grant_opportunities_search_idx on public.grant_opportunities using gin (search);
create index grant_opportunities_owner_agency_idx on public.grant_opportunities (owner_agency_id);

create table public.grant_opportunity_changes (
  id bigint generated always as identity primary key,
  opportunity_id bigint not null references public.grant_opportunities (id) on delete cascade,
  detected_at timestamptz not null default now(),
  fields text[] not null check (cardinality(fields) > 0),
  before jsonb not null,
  after jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index grant_opportunity_changes_opportunity_idx on public.grant_opportunity_changes (opportunity_id, detected_at);

create table public.grant_requirements (
  id bigint generated always as identity primary key,
  opportunity_id bigint not null references public.grant_opportunities (id) on delete cascade,
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- null: derived from an official field
  kind text not null check (kind in ('applicant_type', 'small_business_size', 'for_profit', 'location', 'naics', 'max_employees', 'min_years',
                                     'min_revenue', 'max_revenue', 'certification', 'registration', 'cost_share', 'request_range', 'other')),
  rule jsonb not null default '{}' check (jsonb_typeof(rule) = 'object'), -- typed per kind, checked by zod
  requirement_text text not null check (char_length(btrim(requirement_text)) between 1 and 5000),
  citation_url text not null check (citation_url ~ '^https://[^[:space:]]+$' and char_length(citation_url) <= 2000),
  citation_section text check (char_length(citation_section) <= 300),
  severity text not null default 'hard' check (severity in ('hard', 'adjustable')),
  origin text not null check (origin in ('source_field', 'staff', 'document_extract')),
  review_state text not null default 'pending' check (review_state in ('pending', 'approved', 'rejected')),
  derived_from_hash text, -- source-field rows: the record version they were built from
  created_by uuid,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- source-field rules are public and approved; a staff rule is its agency's and cites an https page and its section (spec §6)
  constraint grant_requirements_by_origin_check check (case origin
    when 'source_field' then owner_agency_id is null and review_state = 'approved' and derived_from_hash is not null
    when 'staff' then owner_agency_id is not null and nullif(btrim(citation_section), '') is not null
    else true end)
);
create index grant_requirements_opportunity_idx on public.grant_requirements (opportunity_id);
create index grant_requirements_owner_agency_idx on public.grant_requirements (owner_agency_id);

create table public.grant_requirement_reviews (
  id bigint generated always as identity primary key,
  owner_agency_id bigint not null references public.agencies (id) on delete cascade,
  opportunity_id bigint not null references public.grant_opportunities (id) on delete cascade,
  content_hash text not null, -- the record version reviewed; a new hash voids the review
  sources_read jsonb not null default '[]' check (jsonb_typeof(sources_read) = 'array'), -- each with its url and retrieved date
  missing_sources jsonb not null default '[]' check (jsonb_typeof(missing_sources) = 'array'), -- each with the reason
  no_requirement jsonb not null default '[]' check (jsonb_typeof(no_requirement) = 'array'), -- eligibility sentences that set no rule, quoted
  eligibility_text_resolved boolean not null default false,
  outcome text not null default 'incomplete' check (outcome in ('complete', 'incomplete')),
  outcome_note text check (char_length(outcome_note) <= 2000),
  deadline_at timestamptz, -- the funder's stated deadline (F2)
  deadline_tz text check (deadline_tz is null or private.grant_tz_valid(deadline_tz)),
  deadline_citation jsonb, -- { quote, url }
  reviewed_by uuid,
  reviewed_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_requirement_reviews_version_key unique (owner_agency_id, opportunity_id, content_hash),
  -- a stated deadline comes with its zone and its quote and https source, or not at all
  constraint grant_requirement_reviews_deadline_check check (num_nulls(deadline_at, deadline_tz, deadline_citation) in (0, 3)
    and (deadline_citation is null or (jsonb_typeof(deadline_citation) = 'object'
                                       and nullif(btrim(deadline_citation ->> 'quote'), '') is not null
                                       and (deadline_citation ->> 'url') ~ '^https://[^[:space:]]+$'))),
  -- the GR007 rule, kept by the table too
  constraint grant_requirement_reviews_approved_check check ((approved_by is null) = (approved_at is null)
    and (approved_at is null or (jsonb_array_length(sources_read) > 0 and missing_sources = '[]' and eligibility_text_resolved)))
);
create index grant_requirement_reviews_opportunity_idx on public.grant_requirement_reviews (opportunity_id);

create trigger set_updated_at before update on public.grant_sources
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_opportunities
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_opportunity_changes
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_requirements
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_requirement_reviews
  for each row execute function private.set_updated_at();

-- F4: test data only from the seed scripts, whoever writes (the seed sets app.grants_seed = 'on' for its own transaction)
create function private.grant_opportunity_origin_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if coalesce(current_setting('app.grants_seed', true), '') <> 'on' then
    raise exception 'Test data can only be written by the seed scripts.' using errcode = 'GR008';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_opportunity_origin_guard() from public, anon, authenticated, service_role;
create trigger grant_opportunities_origin_guard before insert or update of data_origin on public.grant_opportunities
  for each row when (new.data_origin = 'fixture') execute function private.grant_opportunity_origin_guard();

-- ---------------------------------------------------------------- who reads

alter table public.grant_sources enable row level security;
alter table public.grant_opportunities enable row level security;
alter table public.grant_opportunity_changes enable row level security;
alter table public.grant_requirements enable row level security;
alter table public.grant_requirement_reviews enable row level security;

revoke all on public.grant_sources, public.grant_opportunities, public.grant_opportunity_changes, public.grant_requirements,
  public.grant_requirement_reviews from public, anon, authenticated, service_role;
grant select on public.grant_sources to authenticated;
grant select, update on public.grant_sources to service_role; -- the sync records its state (Task 18)
grant select on public.grant_opportunities, public.grant_opportunity_changes, public.grant_requirements, public.grant_requirement_reviews
  to authenticated, service_role;

create policy grant_sources_select on public.grant_sources for select to authenticated
  using (exists (select 1 from private.admin_agency_ids()));
-- public records: any agency member (after MFA); an agency's records: its members only
create policy grant_opportunities_select on public.grant_opportunities for select to authenticated
  using ((owner_agency_id is null and (select private.is_any_agency_member()))
         or owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))));
create policy grant_opportunity_changes_select on public.grant_opportunity_changes for select to authenticated
  using (exists (select 1 from public.grant_opportunities o where o.id = opportunity_id));
create policy grant_requirements_select on public.grant_requirements for select to authenticated
  using (exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)
         and (owner_agency_id is null or owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff'])))));
create policy grant_requirement_reviews_select on public.grant_requirement_reviews for select to authenticated
  using (owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- record helpers (no API role calls them)

-- The normalized fields: the ones a change is detected on and the hash covers (spec §4.4; Task 15's NormalizedOpportunity without its
-- identity and raw), in this order.
create function private.grant_opportunity_fields() returns text[]
language sql immutable set search_path = ''
as $$
  select array['record_type', 'backend', 'opportunity_number', 'simpler_id', 'title', 'funder_name', 'funder_code', 'official_url',
               'additional_info_url', 'instruments', 'source_status', 'open_date', 'close_date', 'close_date_text', 'rolling', 'archive_date',
               'close_at', 'close_tz', 'close_time_basis', 'award_floor_cents', 'award_ceiling_cents', 'total_funding_cents', 'expected_awards',
               'cost_sharing', 'applicant_codes', 'eligibility_text', 'locations', 'assistance_listings', 'description', 'activities',
               'submission_text', 'attachments', 'source_updated_at'];
$$;

-- sha-256 over the normalized fields and data_origin as jsonb (sorted keys; instants in UTC, so the session's zone never changes it). The
-- origin is part of the version: a review of mock or fixture content never stands for the live record (ruling T13-k).
create function private.grant_opportunity_hash(r public.grant_opportunities) returns text
language sql stable set search_path = '' set timezone to 'UTC'
as $$
  select encode(sha256(convert_to((select jsonb_object_agg(f, to_jsonb(r) -> f)
                                   from unnest(private.grant_opportunity_fields() || array['data_origin']) f)::text, 'UTF8')), 'hex');
$$;

-- Inserts the row as built (every column but the generated ones); null when its (source_key, source_id) exists already.
create function private.grant_opportunity_insert(r public.grant_opportunities) returns bigint
language sql set search_path = ''
as $$
  insert into public.grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, record_type, backend,
    opportunity_number, simpler_id, title, funder_name, funder_code, official_url, additional_info_url, instruments, source_status, open_date,
    close_date, close_date_text, rolling, archive_date, close_at, close_tz, close_time_basis, award_floor_cents, award_ceiling_cents,
    total_funding_cents, expected_awards, cost_sharing, applicant_codes, eligibility_text, locations, assistance_listings, description,
    activities, submission_text, attachments, raw, content_hash, source_updated_at, retrieved_at, detail_retrieved_at, last_verified_at,
    review_state, reviewed_by, reviewed_at, review_note, recheck_due, created_by)
  values (r.source_key, r.source_id, r.owner_agency_id, r.data_origin, r.retrieved_from, r.record_type, r.backend, r.opportunity_number,
    r.simpler_id, r.title, r.funder_name, r.funder_code, r.official_url, r.additional_info_url, r.instruments, r.source_status, r.open_date,
    r.close_date, r.close_date_text, r.rolling, r.archive_date, r.close_at, r.close_tz, r.close_time_basis, r.award_floor_cents,
    r.award_ceiling_cents, r.total_funding_cents, r.expected_awards, r.cost_sharing, r.applicant_codes, r.eligibility_text, r.locations,
    r.assistance_listings, r.description, r.activities, r.submission_text, r.attachments, r.raw, r.content_hash, r.source_updated_at,
    coalesce(r.retrieved_at, now()), r.detail_retrieved_at, r.last_verified_at, r.review_state, r.reviewed_by, r.reviewed_at,
    r.review_note, r.recheck_due, r.created_by)
  on conflict (source_key, source_id) do nothing
  returning id;
$$;

-- A new row with the table's defaults for the not-null columns, then p's values.
create function private.grant_opportunity_new(p jsonb) returns public.grant_opportunities
language plpgsql stable set search_path = ''
as $$
declare
  r public.grant_opportunities;
begin
  r.record_type := 'opportunity';
  r.instruments := '{}';
  r.rolling := false;
  r.close_time_basis := 'unknown';
  r.applicant_codes := '{}';
  r.assistance_listings := '{}';
  r.attachments := '[]';
  return jsonb_populate_record(r, p);
end;
$$;

-- The source-field rules of a public record, rebuilt from its current version: applicant codes (hard), cost sharing when required (hard)
-- and the award range (adjustable), each citing the record's official page and the field. A rule that is still wanted keeps its row
-- (and its id, which checks cite) and takes the new hash; one no longer wanted goes; a new one is added. A staff-entered record gets
-- none: its rules are the agency's, pending review.
create function private.grant_requirements_rebuild(p_opportunity_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  o public.grant_opportunities;
  v_field text;
  v_wanted jsonb;
begin
  select * into o from public.grant_opportunities g where g.id = p_opportunity_id;
  if not found or o.owner_agency_id is not null then
    return;
  end if;
  v_field := (select s.name from public.grant_sources s where s.key = o.source_key) || ' field: ';
  v_wanted := coalesce((select jsonb_agg(w) from (
      select 'applicant_type' as kind, jsonb_build_object('codes', o.applicant_codes) as rule,
             'Eligible applicant codes: ' || array_to_string(o.applicant_codes, ', ') as requirement_text,
             v_field || 'Eligible Applicants' as citation_section, 'hard' as severity
      where cardinality(o.applicant_codes) > 0
      union all
      select 'cost_share', '{"required": true}', 'Cost sharing or matching is required.', v_field || 'Cost Sharing or Matching Requirement',
             'hard'
      where o.cost_sharing
      union all
      select 'request_range', jsonb_build_object('floor_cents', o.award_floor_cents, 'ceiling_cents', o.award_ceiling_cents),
             concat_ws('; ', 'Award floor: $' || to_char(o.award_floor_cents / 100.0, 'FM999,999,999,999,990.00'),
                             'Award ceiling: $' || to_char(o.award_ceiling_cents / 100.0, 'FM999,999,999,999,990.00')),
             v_field || 'Award Floor, Award Ceiling', 'adjustable'
      where o.award_floor_cents is not null or o.award_ceiling_cents is not null) w), '[]');

  delete from public.grant_requirements r
  where r.opportunity_id = o.id and r.origin = 'source_field'
    and not exists (select 1 from jsonb_to_recordset(v_wanted) w (kind text, rule jsonb, requirement_text text, citation_section text, severity text)
                    where (w.kind, w.rule, w.requirement_text, o.official_url, w.citation_section, w.severity)
                          = (r.kind, r.rule, r.requirement_text, r.citation_url, r.citation_section, r.severity));
  update public.grant_requirements r set derived_from_hash = o.content_hash
  where r.opportunity_id = o.id and r.origin = 'source_field' and r.derived_from_hash is distinct from o.content_hash;
  insert into public.grant_requirements (opportunity_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin,
                                         review_state, derived_from_hash)
  select o.id, w.kind, w.rule, w.requirement_text, o.official_url, w.citation_section, w.severity, 'source_field', 'approved', o.content_hash
  from jsonb_to_recordset(v_wanted) w (kind text, rule jsonb, requirement_text text, citation_section text, severity text)
  where not exists (select 1 from public.grant_requirements r
                    where r.opportunity_id = o.id and r.origin = 'source_field'
                      and (w.kind, w.rule, w.requirement_text, o.official_url, w.citation_section, w.severity)
                          = (r.kind, r.rule, r.requirement_text, r.citation_url, r.citation_section, r.severity));
end;
$$;

revoke execute on function private.grant_opportunity_fields(), private.grant_opportunity_hash(public.grant_opportunities),
  private.grant_opportunity_insert(public.grant_opportunities), private.grant_opportunity_new(jsonb),
  private.grant_requirements_rebuild(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the worker's writer (service role, ruling P7)

-- Writes one source record (Task 15's normalized shape, plus data_origin and retrieved_from from originFor, raw, and detail: true after
-- a detail fetch) and returns its id, the normalized fields that changed (in field order) and whether it is new. A field p leaves out
-- keeps its stored value, so a search page never blanks what a detail fetch wrote; but when data_origin changes, the row is replaced
-- whole from p (absent fields null or their defaults, the detail to fetch again) and changed starts with data_origin (ruling T13-k, F4).
-- Each upsert sets retrieved_at; last_verified_at is now for a live record and null otherwise (F4). A change writes one
-- grant_opportunity_changes row (the fields, their values before and after) and rebuilds the source-field rules; a new record builds
-- them. 22023 for an unknown field, a staff record, no source, id, data_origin or retrieved_from, an instant without its offset, or a
-- source default time the source has not cited (F2); GR008 for a fixture outside the seed; 23502 and 23514 as the table's checks.
create function public.grant_opportunity_upsert(p jsonb)
returns table (id bigint, changed text[], created boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_fields text[] := private.grant_opportunity_fields();
  v_bad text;
  v_detail boolean;
  v_old public.grant_opportunities;
  v_new public.grant_opportunities;
  v_id bigint;
  v_changed text[];
  v_exists boolean;
  v_replace boolean := false;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A record is a JSON object.' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (v_fields || array['source_key', 'source_id', 'data_origin', 'retrieved_from', 'raw', 'detail']) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  if coalesce(p ->> 'source_key', 'staff') = 'staff' or p ->> 'source_id' is null or p ->> 'data_origin' is null
     or p ->> 'retrieved_from' is null then
    raise exception 'A record needs its source (never staff), its id, its data origin and the origin it was fetched from.'
      using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['close_at']);
  v_detail := coalesce((p ->> 'detail')::boolean, false);

  loop
    select * into v_old from public.grant_opportunities o
    where o.source_key = p ->> 'source_key' and o.source_id = p ->> 'source_id' for update;
    v_exists := found;
    if v_exists and v_old.data_origin = p ->> 'data_origin' then
      v_new := jsonb_populate_record(v_old, p - 'detail');
    else
      -- a new record, or one whose origin changes: nothing of the stored row survives (T13-k)
      v_new := private.grant_opportunity_new(p - 'detail');
      v_replace := v_exists;
    end if;
    if v_new.close_time_basis = 'source_default' and not exists (
         select 1 from public.grant_sources s where s.key = v_new.source_key and s.default_close_citation_url is not null) then
      raise exception 'A source default time is used only when the source''s own instructions are cited.' using errcode = '22023';
    end if;
    v_new.content_hash := private.grant_opportunity_hash(v_new);
    v_new.detail_retrieved_at := case when v_detail then now() else v_new.detail_retrieved_at end;
    v_new.last_verified_at := case when v_new.data_origin = 'live' then now() end;
    exit when v_exists;
    v_id := private.grant_opportunity_insert(v_new);
    if v_id is not null then
      perform private.grant_requirements_rebuild(v_id);
      return query select v_id, '{}'::text[], true;
      return;
    end if;
    -- another writer added it between the two statements: update that row
  end loop;

  v_changed := array(select f from unnest(v_fields) with ordinality x (f, n)
                     where to_jsonb(v_old) -> f is distinct from to_jsonb(v_new) -> f order by n);
  if v_replace then
    v_changed := array['data_origin'] || v_changed;
  end if;
  update public.grant_opportunities o
  set data_origin = v_new.data_origin, retrieved_from = v_new.retrieved_from, raw = v_new.raw, content_hash = v_new.content_hash,
      retrieved_at = now(), detail_retrieved_at = v_new.detail_retrieved_at, last_verified_at = v_new.last_verified_at,
      record_type = v_new.record_type, backend = v_new.backend, opportunity_number = v_new.opportunity_number, simpler_id = v_new.simpler_id,
      title = v_new.title, funder_name = v_new.funder_name, funder_code = v_new.funder_code, official_url = v_new.official_url,
      additional_info_url = v_new.additional_info_url, instruments = v_new.instruments, source_status = v_new.source_status,
      open_date = v_new.open_date, close_date = v_new.close_date, close_date_text = v_new.close_date_text, rolling = v_new.rolling,
      archive_date = v_new.archive_date, close_at = v_new.close_at, close_tz = v_new.close_tz, close_time_basis = v_new.close_time_basis,
      award_floor_cents = v_new.award_floor_cents, award_ceiling_cents = v_new.award_ceiling_cents,
      total_funding_cents = v_new.total_funding_cents, expected_awards = v_new.expected_awards, cost_sharing = v_new.cost_sharing,
      applicant_codes = v_new.applicant_codes, eligibility_text = v_new.eligibility_text, locations = v_new.locations,
      assistance_listings = v_new.assistance_listings, description = v_new.description, activities = v_new.activities,
      submission_text = v_new.submission_text, attachments = v_new.attachments, source_updated_at = v_new.source_updated_at
  where o.id = v_old.id;

  if v_changed <> '{}' then
    insert into public.grant_opportunity_changes (opportunity_id, fields, before, after)
    select v_old.id, v_changed, jsonb_object_agg(f, to_jsonb(v_old) -> f), jsonb_object_agg(f, to_jsonb(v_new) -> f)
    from unnest(v_changed) f;
    perform private.grant_requirements_rebuild(v_old.id);
  end if;
  return query select v_old.id, v_changed, false;
end;
$$;

revoke execute on function public.grant_opportunity_upsert(jsonb) from public, anon, authenticated;
grant execute on function public.grant_opportunity_upsert(jsonb) to service_role;

-- ---------------------------------------------------------------- the agency's writers (signed-in members, after MFA)

-- Adds a staff-entered grant to p.agency_id (any member: owner, admin or staff) and returns its id: public to no one else, pending
-- review, live (entered from the official page, whose origin is kept as retrieved_from), not yet verified, with a generated source id.
-- Its rules come through grant_requirement_add. 42501 for an agency the caller is not in; 22023 for an unknown field, a source default
-- time (staff state the time or leave it unknown) or a time without its offset; 23514 as the table's checks. Audited.
create function public.grant_opportunity_add_staff(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_bad text;
  v_new public.grant_opportunities;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A grant is a JSON object.' using errcode = '22023';
  end if;
  v_agency := (p ->> 'agency_id')::bigint;
  if not private.is_agency_member(v_agency) then
    raise exception 'agency not found' using errcode = '42501';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['agency_id'] || array(select f from unnest(private.grant_opportunity_fields()) f
                                                where f not in ('record_type', 'backend', 'simpler_id', 'source_updated_at'))) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  if p ->> 'close_time_basis' = 'source_default' then
    raise exception 'A grant added by hand states its closing time or leaves it unknown.' using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['close_at']);

  v_new := private.grant_opportunity_new(p - 'agency_id');
  v_new.source_key := 'staff';
  v_new.source_id := gen_random_uuid()::text;
  v_new.owner_agency_id := v_agency;
  v_new.data_origin := 'live';
  v_new.retrieved_from := substring(v_new.official_url from '^https://[^/?#]+');
  v_new.review_state := 'pending';
  v_new.created_by := v_me;
  v_new.content_hash := private.grant_opportunity_hash(v_new);
  v_id := private.grant_opportunity_insert(v_new);

  perform private.audit(v_agency, null, 'grant_opportunity.add', 'grant_opportunity', v_id::text, null,
    jsonb_build_object('title', v_new.title, 'official_url', v_new.official_url), v_me);
  return v_id;
end;
$$;

-- Approves or rejects a staff-entered grant of the caller's agency, with a note. Approval verifies it now, with a re-check due in 30 days
-- (STALE_STAFF_DAYS); rejection clears both. 42501 for a record that is public, another agency's or none; GR004 for staff; 22023 for
-- another state or a blank note. Audited with the state before and after.
create function public.grant_opportunity_review(p_id bigint, p_state text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_before text;
  v_me uuid := (select auth.uid());
begin
  select o.owner_agency_id into v_agency from public.grant_opportunities o where o.id = p_id;
  if v_agency is null or not private.is_agency_member(v_agency) then
    raise exception 'grant not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_state is null or p_state not in ('approved', 'rejected') then
    raise exception 'A review approves or rejects.' using errcode = '22023';
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'A review needs its note.' using errcode = '22023';
  end if;

  select o.review_state into v_before from public.grant_opportunities o where o.id = p_id for update;
  update public.grant_opportunities o
  set review_state = p_state, reviewed_by = v_me, reviewed_at = now(), review_note = btrim(p_note),
      recheck_due = case when p_state = 'approved' then now() + interval '30 days' end,
      last_verified_at = case when p_state = 'approved' and o.data_origin = 'live' then now() end
  where o.id = p_id;
  perform private.audit(v_agency, null, 'grant_opportunity.review', 'grant_opportunity', p_id::text,
    jsonb_build_object('review_state', v_before), jsonb_build_object('review_state', p_state, 'note', btrim(p_note)), v_me);
end;
$$;

-- Adds a staff rule of p.agency_id to a record that agency reads (a public one or its own) and returns its id: pending until an owner or
-- admin approves or rejects it (grant_requirement_decide). p: kind, rule (an object; zod checks its shape),
-- requirement_text (the source's exact words), citation_url (https), citation_section, severity (default hard). 42501 for an agency the
-- caller is not in and a record that agency does not read (or none); 22023 for an unknown field; 23514 as the table's checks. Audited.
create function public.grant_requirement_add(p_opportunity_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_owner bigint;
  v_bad text;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A rule is a JSON object.' using errcode = '22023';
  end if;
  v_agency := (p ->> 'agency_id')::bigint;
  if not private.is_agency_member(v_agency) then
    raise exception 'agency not found' using errcode = '42501';
  end if;
  select o.owner_agency_id into v_owner from public.grant_opportunities o where o.id = p_opportunity_id;
  if not found or (v_owner is not null and v_owner <> v_agency) then
    raise exception 'grant not found' using errcode = '42501';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['agency_id', 'kind', 'rule', 'requirement_text', 'citation_url', 'citation_section', 'severity']) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;

  insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section,
                                         severity, origin, review_state, created_by)
  values (p_opportunity_id, v_agency, p ->> 'kind', coalesce(p -> 'rule', '{}'), btrim(p ->> 'requirement_text'), btrim(p ->> 'citation_url'),
          btrim(p ->> 'citation_section'), coalesce(p ->> 'severity', 'hard'), 'staff', 'pending', v_me)
  returning id into v_id;
  perform private.audit(v_agency, null, 'grant_requirement.add', 'grant_requirement', v_id::text, null,
    jsonb_build_object('opportunity_id', p_opportunity_id, 'kind', p ->> 'kind'), v_me);
  return v_id;
end;
$$;

-- Saves p.agency_id's completeness review of a record's current version (any member prepares it) and returns its id: one row per agency,
-- record and version, so saving again replaces its content and asks for approval again. p: opportunity_id, sources_read,
-- missing_sources, no_requirement (lists), eligibility_text_resolved, outcome (complete or incomplete), outcome_note, and the funder's
-- stated deadline: deadline_at, deadline_tz, deadline_citation { quote, url }, all three or none (F2). 42501 for an agency the caller is
-- not in and a record that agency does not read (or none); 22023 for an unknown field or a deadline without its offset; 23514 as the
-- table's checks. Audited.
create function public.grant_requirement_review_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_opportunity bigint;
  v_owner bigint;
  v_hash text;
  v_bad text;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A review is a JSON object.' using errcode = '22023';
  end if;
  v_agency := (p ->> 'agency_id')::bigint;
  if not private.is_agency_member(v_agency) then
    raise exception 'agency not found' using errcode = '42501';
  end if;
  v_opportunity := (p ->> 'opportunity_id')::bigint;
  select o.owner_agency_id, o.content_hash into v_owner, v_hash from public.grant_opportunities o where o.id = v_opportunity;
  if not found or (v_owner is not null and v_owner <> v_agency) then
    raise exception 'grant not found' using errcode = '42501';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['agency_id', 'opportunity_id', 'sources_read', 'missing_sources', 'no_requirement', 'eligibility_text_resolved',
                        'outcome', 'outcome_note', 'deadline_at', 'deadline_tz', 'deadline_citation']) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['deadline_at']);

  insert into public.grant_requirement_reviews as r (owner_agency_id, opportunity_id, content_hash, sources_read, missing_sources,
    no_requirement, eligibility_text_resolved, outcome, outcome_note, deadline_at, deadline_tz, deadline_citation, reviewed_by, reviewed_at)
  values (v_agency, v_opportunity, v_hash, coalesce(p -> 'sources_read', '[]'), coalesce(p -> 'missing_sources', '[]'),
          coalesce(p -> 'no_requirement', '[]'), coalesce((p ->> 'eligibility_text_resolved')::boolean, false),
          coalesce(p ->> 'outcome', 'incomplete'), nullif(btrim(p ->> 'outcome_note'), ''), (p ->> 'deadline_at')::timestamptz,
          p ->> 'deadline_tz', nullif(p -> 'deadline_citation', 'null'), v_me, now())
  on conflict (owner_agency_id, opportunity_id, content_hash) do update
    set sources_read = excluded.sources_read, missing_sources = excluded.missing_sources, no_requirement = excluded.no_requirement,
        eligibility_text_resolved = excluded.eligibility_text_resolved, outcome = excluded.outcome, outcome_note = excluded.outcome_note,
        deadline_at = excluded.deadline_at, deadline_tz = excluded.deadline_tz, deadline_citation = excluded.deadline_citation,
        reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at, approved_by = null, approved_at = null
  returning r.id into v_id;
  perform private.audit(v_agency, null, 'grant_requirement_review.save', 'grant_requirement_review', v_id::text, null,
    jsonb_build_object('opportunity_id', v_opportunity, 'outcome', coalesce(p ->> 'outcome', 'incomplete'),
                       'missing_sources', jsonb_array_length(coalesce(p -> 'missing_sources', '[]')),
                       'eligibility_text_resolved', coalesce((p ->> 'eligibility_text_resolved')::boolean, false)), v_me);
  return v_id;
end;
$$;

-- Approves or rejects one pending staff rule of the caller's agency (spec §9.7, §8: each rule, with a note; the note is needed to reject).
-- 42501 for another agency's rule (or none); 22023 for a source-field rule, one already decided, no decision or a rejection without a
-- note; GR004 for staff. Audited with the rule, the decision and the note (ruling T13-l).
create function public.grant_requirement_decide(p_id bigint, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_state text;
  v_me uuid := (select auth.uid());
begin
  select q.owner_agency_id into v_agency from public.grant_requirements q where q.id = p_id;
  if not found or (v_agency is not null and not private.is_agency_member(v_agency)) then
    raise exception 'rule not found' using errcode = '42501';
  end if;
  if v_agency is null then
    raise exception 'A rule from an official field is not approved or rejected.' using errcode = '22023';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_approve is null or (not p_approve and nullif(btrim(p_note), '') is null) then
    raise exception 'A rule is approved or rejected, and a rejection needs its note.' using errcode = '22023';
  end if;

  v_state := case when p_approve then 'approved' else 'rejected' end;
  update public.grant_requirements q set review_state = v_state, reviewed_by = v_me, reviewed_at = now()
  where q.id = p_id and q.origin = 'staff' and q.review_state = 'pending';
  if not found then
    raise exception 'Only a pending staff rule is approved or rejected.' using errcode = '22023';
  end if;
  perform private.audit(v_agency, null, 'grant_requirement.decide', 'grant_requirement', p_id::text, '{"review_state": "pending"}',
    jsonb_build_object('review_state', v_state, 'note', nullif(btrim(p_note), '')), v_me);
end;
$$;

-- Approves a review of the caller's agency. It approves no rule: each staff rule is decided on its own first (ruling T13-l). Approving
-- an approved review changes nothing. 42501 for another agency's review (or none); GR004 for staff; GR013 when the record changed after
-- the review was saved; GR007 while no source was read, official documents are missing or the eligibility text is unresolved; GR012
-- while the agency has a pending staff rule on the record. Audited.
create function public.grant_requirement_review_approve(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_review public.grant_requirement_reviews;
  v_me uuid := (select auth.uid());
begin
  select * into v_review from public.grant_requirement_reviews r where r.id = p_id;
  if not found or not private.is_agency_member(v_review.owner_agency_id) then
    raise exception 'review not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_review.owner_agency_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select * into v_review from public.grant_requirement_reviews r where r.id = p_id for update;
  -- for share: the worker's upsert cannot move the version while this approval runs
  if v_review.content_hash is distinct from (select o.content_hash from public.grant_opportunities o where o.id = v_review.opportunity_id
                                              for share) then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  if jsonb_array_length(v_review.sources_read) = 0 or v_review.missing_sources <> '[]' or not v_review.eligibility_text_resolved then
    raise exception 'This review cannot be approved while official documents are missing.' using errcode = 'GR007';
  end if;
  if exists (select 1 from public.grant_requirements q
             where q.opportunity_id = v_review.opportunity_id and q.owner_agency_id = v_review.owner_agency_id and q.origin = 'staff'
               and q.review_state = 'pending') then
    raise exception 'Approve or reject each staff rule on this grant before approving the review.' using errcode = 'GR012';
  end if;
  if v_review.approved_at is not null then
    return;
  end if;

  update public.grant_requirement_reviews r set approved_by = v_me, approved_at = now() where r.id = p_id;
  perform private.audit(v_review.owner_agency_id, null, 'grant_requirement_review.approve', 'grant_requirement_review', p_id::text, null,
    jsonb_build_object('opportunity_id', v_review.opportunity_id, 'content_hash', v_review.content_hash), v_me);
end;
$$;

revoke execute on function public.grant_opportunity_add_staff(jsonb), public.grant_opportunity_review(bigint, text, text),
  public.grant_requirement_add(bigint, jsonb), public.grant_requirement_decide(bigint, boolean, text),
  public.grant_requirement_review_save(jsonb), public.grant_requirement_review_approve(bigint) from public, anon;
grant execute on function public.grant_opportunity_add_staff(jsonb), public.grant_opportunity_review(bigint, text, text),
  public.grant_requirement_add(bigint, jsonb), public.grant_requirement_decide(bigint, boolean, text),
  public.grant_requirement_review_save(jsonb), public.grant_requirement_review_approve(bigint) to authenticated;
