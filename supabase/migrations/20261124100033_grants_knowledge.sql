-- Grant intelligence Phase 3 Task 5 (spec §4.2, §7.2, §7.3; rulings P3-12, P7; F4): the knowledge store and its licence model.
--  * grant_knowledge_items (the catalogue), grant_knowledge_versions (one per fetched snapshot) and grant_knowledge_sections (the retrieval
--    unit; `search` is the heading at weight A and the text at weight B, GIN). Versions and sections copy owner_agency_id from the item, so
--    their select policy needs no join. Beyond the spec's columns (P3-12): items.last_checked_at and last_check_code, versions.page_starts.
--  * private.grant_knowledge_allows(item, use): spec §7.2's table, the rule of licenceAllows in src/lib/grants/knowledge/licence.ts. Whenever an
--    item's licence stops allowing `store` (a review, an exclusion, a revocation), a trigger nulls its stored section text and keeps the hashes.
--  * Members: grant_knowledge_item_add, grant_knowledge_item_review (GR045, GR032), grant_knowledge_item_exclude, grant_knowledge_item_revoke and
--    grant_knowledge_playbook_save. An agency's row needs its owner or admin (GR004); a shared row the platform owner (GR030). Audited as
--    grant_knowledge.<verb> on the item's agency (a shared row: the platform's own).
--  * Service role: grant_knowledge_version_save (GR029 until official_documents is approved), grant_knowledge_item_auto (a grant's own
--    documents: FEDERAL_DOMAINS, .mil and .fed.us are public domain; any other host, state and city .gov sites too, is link_only with 30-word
--    quotes; ruling P3-12 over spec §4.2's ".gov" sentence) and grant_knowledge_item_checked.
--  * private.grant_knowledge_retrievable(item, agency): spec §7.2 bullet 3.

-- ---------------------------------------------------------------- tables

create table public.grant_knowledge_items (
  id bigint generated always as identity primary key,
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- null: shared
  scope text not null check (scope in ('global', 'funder', 'program')),
  funder_id bigint references public.grant_funders (id),
  opportunity_id bigint references public.grant_opportunities (id) on delete cascade,
  assistance_listings text[] not null default '{}',
  doc_type text not null check (doc_type in ('regulation', 'policy_guide', 'nofo', 'application_guide', 'rubric', 'faq', 'notice', 'form_instructions',
                                             'reviewer_guidance', 'guidance_page', 'program_page', 'sample_application', 'playbook', 'award_list', 'other')),
  title text not null check (char_length(btrim(title)) between 1 and 1000),
  publisher text check (char_length(publisher) <= 500),
  version_label text check (char_length(version_label) <= 200),
  effective_date date,
  superseded_by bigint references public.grant_knowledge_items (id) check (superseded_by <> id),
  author_type text not null default 'unknown' check (author_type in ('federal_employee', 'contractor', 'grantee', 'applicant', 'foundation',
                                                                     'state_local_government', 'agency', 'unknown')),
  source_url text check (source_url ~ '^https://[^[:space:]]+$' and char_length(source_url) <= 2000),
  mirror_url text check (mirror_url ~ '^https://[^[:space:]]+$' and char_length(mirror_url) <= 2000),
  summary_note text check (char_length(summary_note) <= 1000), -- our own note; the only text shown for a link_only item
  licence_status text not null check (licence_status in ('public_domain_us_gov', 'open_licence', 'licensed', 'permission_on_file', 'agency_owned',
                                                         'link_only', 'excluded')),
  licence_basis text check (char_length(licence_basis) <= 1000), -- the review requires it (GR032)
  licence_reference text check (char_length(licence_reference) <= 1000),
  licence_scope text[] check (licence_scope <@ array['store', 'quote', 'summarize', 'model_processing']),
  licence_expires_on date,
  revoked_at timestamptz,
  third_party_flags text[] not null default '{}' check (third_party_flags <@ array['logo', 'image_credit', 'contractor_text', 'quoted_material']),
  attribution_text text check (char_length(attribution_text) <= 1000),
  max_quote_words int check (max_quote_words >= 0), -- null: no limit
  evidence_label text not null check (evidence_label in ('verified', 'verified_mirror', 'reported')),
  reviewed_by uuid, -- no foreign key: the record outlives the account
  reviewed_at timestamptz,
  excluded_reason text check (char_length(excluded_reason) <= 1000),
  freshness_days int check (freshness_days between 1 and 366), -- null: not fetched again on a schedule (spec §7.3)
  next_check_at timestamptz,
  current_version_id bigint, -- foreign key below, once the versions table exists
  last_checked_at timestamptz,
  last_check_code text check (last_check_code ~ '^[a-z0-9_]{1,40}$'),
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  retrieved_from text not null check (char_length(retrieved_from) between 1 and 500),
  created_by uuid, -- null = the worker; no foreign key, as reviewed_by
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_knowledge_items_scope_target_check check ((scope <> 'funder' or funder_id is not null) and (scope <> 'program' or opportunity_id is not null)),
  constraint grant_knowledge_items_owner_check check (owner_agency_id is not null or licence_status not in ('licensed', 'permission_on_file', 'agency_owned')),
  constraint grant_knowledge_items_url_check check ((source_url is null) = (doc_type = 'playbook')),
  constraint grant_knowledge_items_excluded_check check (licence_status <> 'excluded' or nullif(btrim(excluded_reason), '') is not null),
  constraint grant_knowledge_items_reviewed_check check (reviewed_by is null or (evidence_label <> 'reported' and licence_status <> 'excluded'))
);
create unique index grant_knowledge_items_url_key on public.grant_knowledge_items ((coalesce(owner_agency_id, 0)), source_url) where source_url is not null;
create index grant_knowledge_items_owner_agency_idx on public.grant_knowledge_items (owner_agency_id);
create index grant_knowledge_items_opportunity_idx on public.grant_knowledge_items (opportunity_id);
create index grant_knowledge_items_funder_idx on public.grant_knowledge_items (funder_id);
create index grant_knowledge_items_superseded_by_idx on public.grant_knowledge_items (superseded_by);
create trigger set_updated_at before update on public.grant_knowledge_items for each row execute function private.set_updated_at();

create table public.grant_knowledge_versions (
  id bigint generated always as identity primary key,
  item_id bigint not null references public.grant_knowledge_items (id) on delete cascade,
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- the item's
  url_fetched text check (char_length(url_fetched) <= 2000),
  final_url text check (char_length(final_url) <= 2000),
  http_status int check (http_status between 100 and 599),
  etag text check (char_length(etag) <= 500),
  last_modified text check (char_length(last_modified) <= 200), -- the header as sent, for If-Modified-Since
  mime text check (char_length(mime) <= 200),
  bytes bigint check (bytes >= 0),
  raw_sha256 text check (raw_sha256 ~ '^[0-9a-f]{64}$'),
  text_hash text not null check (text_hash ~ '^[0-9a-f]{64}$'), -- sha-256 of the normalized text (spec §6.2)
  fold_version smallint not null default 1,
  text_status text not null check (text_status in ('pending', 'read', 'no_text', 'too_large', 'failed', 'blocked_robots', 'blocked_terms')),
  text_stored boolean not null default false, -- true only when the item's licence allowed `store` (spec §7.2)
  pages int check (pages >= 0),
  page_starts int[] not null, -- the offset in the normalized text where each page starts
  retrieved_at timestamptz not null default now(),
  retrieved_from text not null check (char_length(retrieved_from) between 1 and 500),
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_knowledge_versions_text_key unique (item_id, text_hash)
);
create index grant_knowledge_versions_owner_agency_idx on public.grant_knowledge_versions (owner_agency_id);
create trigger set_updated_at before update on public.grant_knowledge_versions for each row execute function private.set_updated_at();
alter table public.grant_knowledge_items add constraint grant_knowledge_items_current_version_fkey
  foreign key (current_version_id) references public.grant_knowledge_versions (id);
create index grant_knowledge_items_current_version_idx on public.grant_knowledge_items (current_version_id);

create table public.grant_knowledge_sections (
  id bigint generated always as identity primary key,
  version_id bigint not null references public.grant_knowledge_versions (id) on delete cascade,
  item_id bigint not null references public.grant_knowledge_items (id) on delete cascade,
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- the item's
  section_no int not null check (section_no >= 0),
  heading text check (char_length(heading) <= 1000),
  section_kind text not null default 'other' check (section_kind in ('eligibility', 'review_criteria', 'budget', 'application_contents', 'submission',
                                                                     'program_description', 'award_information', 'reporting', 'reviewer_guidance', 'other')),
  page_from int check (page_from >= 1),
  page_to int check (page_to >= page_from),
  char_start int not null check (char_start >= 0), -- offsets in the version's normalized text
  char_end int not null check (char_end >= char_start),
  section_hash text not null check (section_hash ~ '^[0-9a-f]{64}$'),
  text text, -- null unless the version's text_stored
  search tsvector generated always as (
    setweight(to_tsvector('english', coalesce(heading, '')), 'A') || setweight(to_tsvector('english', coalesce(text, '')), 'B')) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_knowledge_sections_no_key unique (version_id, section_no)
);
create index grant_knowledge_sections_search_idx on public.grant_knowledge_sections using gin (search);
create index grant_knowledge_sections_item_idx on public.grant_knowledge_sections (item_id);
create index grant_knowledge_sections_owner_agency_idx on public.grant_knowledge_sections (owner_agency_id);
create trigger set_updated_at before update on public.grant_knowledge_sections for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- guards

-- F4: test data only from the seed scripts (the pattern of private.grant_opportunity_origin_guard)
create function private.grant_knowledge_origin_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if coalesce(current_setting('app.grants_seed', true), '') <> 'on' then
    raise exception 'Test data can only be written by the seed scripts.' using errcode = 'GR008';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_knowledge_origin_guard() from public, anon, authenticated, service_role;
create trigger grant_knowledge_items_origin_guard before insert or update of data_origin on public.grant_knowledge_items
  for each row when (new.data_origin = 'fixture') execute function private.grant_knowledge_origin_guard();
create trigger grant_knowledge_versions_origin_guard before insert or update of data_origin on public.grant_knowledge_versions
  for each row when (new.data_origin = 'fixture') execute function private.grant_knowledge_origin_guard();

-- the free text a person writes (CR020); a playbook's text is checked in grant_knowledge_playbook_save, since fetched official text shares the
-- sections' column
create trigger reject_sensitive_summary_note before insert or update of summary_note on public.grant_knowledge_items
  for each row execute function private.grant_reject_sensitive('summary_note');
create trigger reject_sensitive_excluded_reason before insert or update of excluded_reason on public.grant_knowledge_items
  for each row execute function private.grant_reject_sensitive('excluded_reason');
create trigger reject_sensitive_licence_basis before insert or update of licence_basis on public.grant_knowledge_items
  for each row execute function private.grant_reject_sensitive('licence_basis');
create trigger reject_sensitive_licence_reference before insert or update of licence_reference on public.grant_knowledge_items
  for each row execute function private.grant_reject_sensitive('licence_reference');
create trigger reject_sensitive_attribution_text before insert or update of attribution_text on public.grant_knowledge_items
  for each row execute function private.grant_reject_sensitive('attribution_text');

-- ---------------------------------------------------------------- the licence model (spec §7.2)

-- Whether the item's licence allows p_use (store, quote, summarize, model_processing) today. As licenceAllows in knowledge/licence.ts.
create function private.grant_knowledge_allows(i public.grant_knowledge_items, p_use text) returns boolean
language sql stable set search_path = ''
as $$
  select i.revoked_at is null and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
     and case i.licence_status
           when 'public_domain_us_gov' then true
           when 'agency_owned' then true
           -- an open licence that permits commercial use and derivatives is recorded with every use in its scope; any other is link_only
           when 'open_licence' then coalesce(i.licence_scope @> array['store', 'quote', 'summarize', 'model_processing'], false)
           when 'licensed' then coalesce(p_use = any (i.licence_scope), false)
           when 'permission_on_file' then coalesce(p_use = any (i.licence_scope), false)
           else false end;
$$;
revoke execute on function private.grant_knowledge_allows(public.grant_knowledge_items, text) from public, anon, authenticated, service_role;

-- An item whose licence no longer allows `store` keeps no section text: the hashes, offsets and headings stay.
create function private.grant_knowledge_text_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if not private.grant_knowledge_allows(new, 'store') then
    update public.grant_knowledge_sections s set text = null where s.item_id = new.id and s.text is not null;
    update public.grant_knowledge_versions v set text_stored = false where v.item_id = new.id and v.text_stored;
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_knowledge_text_guard() from public, anon, authenticated, service_role;
create trigger grant_knowledge_items_text_guard after update of licence_status, licence_scope, licence_expires_on, revoked_at
  on public.grant_knowledge_items for each row execute function private.grant_knowledge_text_guard();

-- Whether Phase 4 may retrieve the item for p_agency_id (spec §7.2 bullet 3).
create function private.grant_knowledge_retrievable(i public.grant_knowledge_items, p_agency_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select (i.owner_agency_id is null or i.owner_agency_id = p_agency_id)
     and i.reviewed_by is not null -- Task 22 completes this half: the agency's approved profile review covering a grant's own federal attachment
     and i.revoked_at is null
     and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
     and i.evidence_label <> 'reported'
     and i.licence_status <> 'excluded';
$$;
revoke execute on function private.grant_knowledge_retrievable(public.grant_knowledge_items, bigint) from public, anon, authenticated, service_role;

-- The host of an https address, lower case, without user info, port or a trailing dot.
create function private.grant_knowledge_host(p_url text) returns text
language sql immutable set search_path = ''
as $$
  select rtrim(lower(substring(p_url from '^https://(?:[^/?#@]*@)?([^/?#:]+)')), '.');
$$;
revoke execute on function private.grant_knowledge_host(text) from public, anon, authenticated, service_role;

-- A federal body's host: under FEDERAL_DOMAINS (the list of knowledge/licence.ts, which its unit test compares with this one), .mil or .fed.us.
create function private.grant_knowledge_federal_host(p_host text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_host like '%.mil' or p_host like '%.fed.us' or exists (
    select 1 from unnest(
      -- FEDERAL_DOMAINS
      array['grants.gov', 'nsf.gov', 'nih.gov', 'hhs.gov', 'energy.gov', 'usda.gov', 'sba.gov', 'ed.gov', 'commerce.gov', 'eda.gov', 'osti.gov', 'ftc.gov', 'ecfr.gov', 'govinfo.gov', 'federalregister.gov', 'sam.gov', 'usaspending.gov']
    ) d
    where p_host = d or right(p_host, char_length(d) + 1) = '.' || d), false);
$$;
revoke execute on function private.grant_knowledge_federal_host(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- who may change an item

-- An agency's rows: its owners and admins (GR004). Shared rows (p_agency_id null): the platform owner (GR030).
create function private.grant_knowledge_require_admin(p_agency_id bigint) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p_agency_id is null then
    if not public.is_platform_owner() then
      raise exception 'Only the platform owner can do this.' using errcode = 'GR030';
    end if;
  elsif not exists (select 1 from private.agency_ids_with_role(array['owner', 'admin']) a where a = p_agency_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
end;
$$;
revoke execute on function private.grant_knowledge_require_admin(bigint) from public, anon, authenticated, service_role;

-- The item, locked, for a member's change. Another agency's row is not found (P0002).
create function private.grant_knowledge_reach(p_id bigint) returns public.grant_knowledge_items
language plpgsql set search_path = ''
as $$
declare
  v public.grant_knowledge_items;
begin
  select * into v from public.grant_knowledge_items i where i.id = p_id for update;
  if not found or (v.owner_agency_id is not null and not private.is_agency_member(v.owner_agency_id)) then
    raise exception 'No such knowledge item.' using errcode = 'P0002';
  end if;
  perform private.grant_knowledge_require_admin(v.owner_agency_id);
  return v;
end;
$$;
revoke execute on function private.grant_knowledge_reach(bigint) from public, anon, authenticated, service_role;

-- A grant an item of p_agency_id may name: it exists, and an agency's private grant only for that agency (GR021, as if it did not exist).
create function private.grant_knowledge_require_grant(p_opportunity_id bigint, p_agency_id bigint) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_owner bigint;
begin
  if p_opportunity_id is null then
    return;
  end if;
  select o.owner_agency_id into v_owner from public.grant_opportunities o where o.id = p_opportunity_id;
  if not found or (v_owner is not null and v_owner is distinct from p_agency_id) then
    raise exception 'This grant was not found. Open the Grant Finder again.' using errcode = 'GR021';
  end if;
end;
$$;
revoke execute on function private.grant_knowledge_require_grant(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- member writers (P7)

-- A document to catalogue. p: title, doc_type, scope, evidence_label, source_url (required); agency_id (null: shared, the platform owner's),
-- funder_id, opportunity_id, assistance_listings, publisher, version_label, effective_date, author_type, mirror_url, summary_note,
-- freshness_days. It waits for its licence review as link_only with no quotes, and the agency's owners and admins are told. A playbook is
-- saved with grant_knowledge_playbook_save. Returns the item's id.
create function public.grant_knowledge_item_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v public.grant_knowledge_items;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'agency_id', 'scope', 'funder_id', 'opportunity_id', 'assistance_listings', 'doc_type', 'title', 'publisher', 'version_label', 'effective_date',
       'author_type', 'source_url', 'mirror_url', 'summary_note', 'evidence_label', 'freshness_days'))
     or (p ? 'assistance_listings' and jsonb_typeof(p -> 'assistance_listings') not in ('array', 'null'))
     or p ->> 'doc_type' = 'playbook' or nullif(btrim(p ->> 'source_url'), '') is null then
    raise exception 'A knowledge item takes its description and official address; its licence is recorded by the review.' using errcode = '22023';
  end if;
  v_agency := (p ->> 'agency_id')::bigint;
  perform private.grant_knowledge_require_admin(v_agency);
  perform private.grant_knowledge_require_grant((p ->> 'opportunity_id')::bigint, v_agency);

  insert into public.grant_knowledge_items (owner_agency_id, scope, funder_id, opportunity_id, assistance_listings, doc_type, title, publisher,
                                            version_label, effective_date, author_type, source_url, mirror_url, summary_note, licence_status,
                                            max_quote_words, evidence_label, freshness_days, data_origin, retrieved_from, created_by)
  values (v_agency, p ->> 'scope', (p ->> 'funder_id')::bigint, (p ->> 'opportunity_id')::bigint,
          array(select jsonb_array_elements_text(case when jsonb_typeof(p -> 'assistance_listings') = 'array' then p -> 'assistance_listings' end)),
          p ->> 'doc_type', btrim(p ->> 'title'), nullif(btrim(p ->> 'publisher'), ''), nullif(btrim(p ->> 'version_label'), ''),
          (p ->> 'effective_date')::date, coalesce(p ->> 'author_type', 'unknown'), btrim(p ->> 'source_url'), nullif(btrim(p ->> 'mirror_url'), ''),
          nullif(btrim(p ->> 'summary_note'), ''), 'link_only', 0, p ->> 'evidence_label', (p ->> 'freshness_days')::int, 'live',
          'https://' || private.grant_knowledge_host(btrim(p ->> 'source_url')), auth.uid())
  returning * into v;

  perform private.audit(coalesce(v_agency, private.platform_agency_id()), null, 'grant_knowledge.add', 'grant_knowledge_item', v.id::text, null,
    jsonb_build_object('title', v.title, 'doc_type', v.doc_type, 'scope', v.scope, 'source_url', v.source_url, 'evidence_label', v.evidence_label),
    auth.uid());
  perform private.grant_review_notify(coalesce(v_agency, private.platform_agency_id()),
    private.grant_agency_admins(coalesce(v_agency, private.platform_agency_id())),
    'A knowledge item is waiting for licence review: ' || left(v.title, 200) || '.', '/knowledge', 'grant_knowledge_review:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_knowledge_item_add(jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_add(jsonb) to authenticated;

-- The licence check (spec §7.2). p: licence_status and licence_basis (required); licence_reference and licence_scope (required for licensed
-- and permission_on_file), licence_expires_on, third_party_flags, attribution_text, max_quote_words (left out: the stored limit stays). GR045
-- for an item reported by another site, GR032 for a missing licence field. Excluding is grant_knowledge_item_exclude. The platform owner's
-- review of a shared item counts for every agency. A status that does not allow `store` drops the stored text (the text guard).
create function public.grant_knowledge_item_review(p_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.grant_knowledge_items;
  v_after public.grant_knowledge_items;
  v_status text := nullif(btrim(p ->> 'licence_status'), '');
  v_scope text[] := case when jsonb_typeof(p -> 'licence_scope') = 'array' then array(select jsonb_array_elements_text(p -> 'licence_scope')) end;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'licence_status', 'licence_basis', 'licence_reference', 'licence_scope', 'licence_expires_on', 'third_party_flags', 'attribution_text',
       'max_quote_words'))
     or (p ? 'licence_scope' and jsonb_typeof(p -> 'licence_scope') not in ('array', 'null'))
     or (p ? 'third_party_flags' and jsonb_typeof(p -> 'third_party_flags') not in ('array', 'null')) then
    raise exception 'A licence check takes only the licence fields.' using errcode = '22023';
  end if;
  v_before := private.grant_knowledge_reach(p_id);
  if v_before.evidence_label = 'reported' then
    raise exception 'This item was reported by another site. Check it on the official page before it is used.' using errcode = 'GR045';
  end if;
  if v_status is null or nullif(btrim(p ->> 'licence_basis'), '') is null
     or (v_status in ('licensed', 'permission_on_file') and (nullif(btrim(p ->> 'licence_reference'), '') is null or coalesce(cardinality(v_scope), 0) = 0)) then
    raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;

  update public.grant_knowledge_items i
  set licence_status = v_status, licence_basis = btrim(p ->> 'licence_basis'), licence_reference = nullif(btrim(p ->> 'licence_reference'), ''),
      licence_scope = v_scope, licence_expires_on = (p ->> 'licence_expires_on')::date,
      third_party_flags = array(select jsonb_array_elements_text(case when jsonb_typeof(p -> 'third_party_flags') = 'array' then p -> 'third_party_flags' end)),
      attribution_text = nullif(btrim(p ->> 'attribution_text'), ''),
      max_quote_words = case when p ? 'max_quote_words' then (p ->> 'max_quote_words')::int else i.max_quote_words end,
      reviewed_by = auth.uid(), reviewed_at = now()
  where i.id = p_id
  returning * into v_after;

  perform private.audit(coalesce(v_after.owner_agency_id, private.platform_agency_id()), null, 'grant_knowledge.review', 'grant_knowledge_item',
    p_id::text,
    jsonb_build_object('licence_status', v_before.licence_status, 'licence_basis', v_before.licence_basis, 'licence_scope', v_before.licence_scope,
                       'licence_expires_on', v_before.licence_expires_on, 'reviewed_by', v_before.reviewed_by),
    jsonb_build_object('licence_status', v_after.licence_status, 'licence_basis', v_after.licence_basis, 'licence_scope', v_after.licence_scope,
                       'licence_expires_on', v_after.licence_expires_on, 'licence_reference', v_after.licence_reference,
                       'third_party_flags', v_after.third_party_flags, 'max_quote_words', v_after.max_quote_words),
    auth.uid());
end;
$$;
revoke execute on function public.grant_knowledge_item_review(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_review(bigint, jsonb) to authenticated;

-- Never to be used, with the reason so nobody adds it again (spec §7.2). Its review is cleared and its stored text dropped (the text guard).
create function public.grant_knowledge_item_exclude(p_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.grant_knowledge_items;
begin
  if nullif(btrim(p_reason), '') is null or char_length(btrim(p_reason)) > 1000 then
    raise exception 'Give the reason, in at most 1,000 characters, so nobody adds it again.' using errcode = '22023';
  end if;
  v_before := private.grant_knowledge_reach(p_id);
  update public.grant_knowledge_items i
  set licence_status = 'excluded', excluded_reason = btrim(p_reason), max_quote_words = 0, reviewed_by = null, reviewed_at = null
  where i.id = p_id;
  perform private.audit(coalesce(v_before.owner_agency_id, private.platform_agency_id()), null, 'grant_knowledge.exclude', 'grant_knowledge_item',
    p_id::text, jsonb_build_object('licence_status', v_before.licence_status, 'reviewed_by', v_before.reviewed_by),
    jsonb_build_object('licence_status', 'excluded', 'excluded_reason', btrim(p_reason)), auth.uid());
end;
$$;
revoke execute on function public.grant_knowledge_item_exclude(bigint, text) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_exclude(bigint, text) to authenticated;

-- The licence or permission was withdrawn: revoked_at is set (the first time only) and, in the same transaction, the stored section text is
-- deleted by the text guard; the hashes stay.
create function public.grant_knowledge_item_revoke(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.grant_knowledge_items;
  v_at timestamptz;
begin
  v_before := private.grant_knowledge_reach(p_id);
  update public.grant_knowledge_items i set revoked_at = coalesce(i.revoked_at, now()) where i.id = p_id returning i.revoked_at into v_at;
  perform private.audit(coalesce(v_before.owner_agency_id, private.platform_agency_id()), null, 'grant_knowledge.revoke', 'grant_knowledge_item',
    p_id::text, jsonb_build_object('revoked_at', v_before.revoked_at), jsonb_build_object('revoked_at', v_at), auth.uid());
end;
$$;
revoke execute on function public.grant_knowledge_item_revoke(bigint) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_revoke(bigint) to authenticated;

-- The agency's own playbook (spec §4.2). p: agency_id, title, sections [{heading, text, section_kind}] (required); id (to save one of the
-- agency's playbooks again), summary_note, scope (default global), funder_id, opportunity_id. The item is agency_owned with no URL and is
-- reviewed by its writer, an owner or admin. The text is one version (retrieved_from 'agency'): the sections joined by a blank line, each
-- with its offsets and hash. The same text again adds no version. Returns the item's id.
create function public.grant_knowledge_playbook_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := (p ->> 'agency_id')::bigint;
  v_item public.grant_knowledge_items;
  v_text text;
  v_hash text;
  v_version bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'id', 'agency_id', 'title', 'summary_note', 'scope', 'funder_id', 'opportunity_id', 'sections'))
     or v_agency is null or jsonb_typeof(p -> 'sections') is distinct from 'array' or jsonb_array_length(p -> 'sections') = 0
     or exists (select 1 from jsonb_array_elements(p -> 'sections') s
                where jsonb_typeof(s) <> 'object' or jsonb_typeof(s -> 'text') is distinct from 'string' or btrim(s ->> 'text') = '') then
    raise exception 'A playbook takes its agency, title and sections of text.' using errcode = '22023';
  end if;
  perform private.grant_knowledge_require_admin(v_agency);
  perform private.grant_knowledge_require_grant((p ->> 'opportunity_id')::bigint, v_agency);
  -- as private.grant_reject_sensitive, on the playbook's own words
  if private.grant_sensitive_kind(p ->> 'title') is not null
     or exists (select 1 from jsonb_array_elements(p -> 'sections') s
                where private.grant_sensitive_kind(s ->> 'heading') is not null or private.grant_sensitive_kind(s ->> 'text') is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;

  if p ? 'id' then
    v_item := private.grant_knowledge_reach((p ->> 'id')::bigint);
    if v_item.doc_type <> 'playbook' or v_item.owner_agency_id is distinct from v_agency then
      raise exception 'This is not a playbook of this agency.' using errcode = '22023';
    end if;
    update public.grant_knowledge_items i
    set title = btrim(p ->> 'title'), summary_note = nullif(btrim(p ->> 'summary_note'), ''), scope = coalesce(p ->> 'scope', 'global'),
        funder_id = (p ->> 'funder_id')::bigint, opportunity_id = (p ->> 'opportunity_id')::bigint, reviewed_by = auth.uid(), reviewed_at = now()
    where i.id = v_item.id
    returning * into v_item;
  else
    insert into public.grant_knowledge_items (owner_agency_id, scope, funder_id, opportunity_id, doc_type, title, author_type, summary_note,
                                              licence_status, licence_basis, evidence_label, reviewed_by, reviewed_at, data_origin, retrieved_from,
                                              created_by)
    values (v_agency, coalesce(p ->> 'scope', 'global'), (p ->> 'funder_id')::bigint, (p ->> 'opportunity_id')::bigint, 'playbook',
            btrim(p ->> 'title'), 'agency', nullif(btrim(p ->> 'summary_note'), ''), 'agency_owned', 'Written by the agency', 'verified',
            auth.uid(), now(), 'live', 'agency', auth.uid())
    returning * into v_item;
  end if;

  v_text := (select string_agg(x.s ->> 'text', E'\n\n' order by x.n) from jsonb_array_elements(p -> 'sections') with ordinality x (s, n));
  v_hash := encode(sha256(convert_to(v_text, 'UTF8')), 'hex');
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, mime, bytes, raw_sha256, text_hash, text_status, text_stored, pages,
                                               page_starts, retrieved_from, data_origin)
  values (v_item.id, v_agency, 'text/plain', octet_length(convert_to(v_text, 'UTF8')), v_hash, v_hash, 'read', true, 1, '{0}', 'agency', 'live')
  on conflict (item_id, text_hash) do nothing
  returning id into v_version;
  if v_version is not null then
    insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, section_kind, page_from, page_to,
                                                 char_start, char_end, section_hash, text)
    select v_version, v_item.id, v_agency, x.n, nullif(btrim(x.s ->> 'heading'), ''), coalesce(x.s ->> 'section_kind', 'other'), 1, 1, x.start,
           x.start + char_length(x.s ->> 'text'), encode(sha256(convert_to(x.s ->> 'text', 'UTF8')), 'hex'), x.s ->> 'text'
    from (select t.s, t.n::int as n,
                 coalesce(sum(char_length(t.s ->> 'text') + 2) over (order by t.n rows between unbounded preceding and 1 preceding), 0)::int as start
          from jsonb_array_elements(p -> 'sections') with ordinality t (s, n)) x;
    update public.grant_knowledge_items i set current_version_id = v_version where i.id = v_item.id;
  end if;

  perform private.audit(v_agency, null, 'grant_knowledge.playbook_save', 'grant_knowledge_item', v_item.id::text, null,
    jsonb_build_object('title', v_item.title, 'scope', v_item.scope, 'version_id', v_version, 'text_hash', v_hash), auth.uid());
  return v_item.id;
end;
$$;
revoke execute on function public.grant_knowledge_playbook_save(jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_playbook_save(jsonb) to authenticated;

-- ---------------------------------------------------------------- service-role writers (P7)

-- A fetched snapshot and its sections (the fetcher, Task 7). p: item_id, text_hash, text_status, page_starts, retrieved_from, data_origin
-- (required); url_fetched, final_url, http_status, etag, last_modified, mime, bytes, raw_sha256, pages, retrieved_at, sections [{section_no,
-- heading, section_kind, page_from, page_to, char_start, char_end, section_hash, text}]. GR029 until the official_documents source is
-- approved. Section text is stored only when the item's licence allows `store`; otherwise the sections keep their hashes, offsets and
-- headings. The same text again (item_id, text_hash) adds nothing. The version becomes the item's current one; returns its id.
create function public.grant_knowledge_version_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.grant_knowledge_items;
  v_store boolean;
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
  v_store := private.grant_knowledge_allows(v_item, 'store');

  insert into public.grant_knowledge_versions (item_id, owner_agency_id, url_fetched, final_url, http_status, etag, last_modified, mime, bytes,
                                               raw_sha256, text_hash, text_status, text_stored, pages, page_starts, retrieved_at, retrieved_from,
                                               data_origin)
  values (v_item.id, v_item.owner_agency_id, p ->> 'url_fetched', p ->> 'final_url', (p ->> 'http_status')::int, p ->> 'etag', p ->> 'last_modified',
          p ->> 'mime', (p ->> 'bytes')::bigint, p ->> 'raw_sha256', p ->> 'text_hash', p ->> 'text_status', v_store, (p ->> 'pages')::int,
          array(select x::int from jsonb_array_elements_text(p -> 'page_starts') x), coalesce((p ->> 'retrieved_at')::timestamptz, now()),
          p ->> 'retrieved_from', p ->> 'data_origin')
  on conflict (item_id, text_hash) do nothing
  returning id into v_id;

  if v_id is null then
    select v.id into v_id from public.grant_knowledge_versions v where v.item_id = v_item.id and v.text_hash = p ->> 'text_hash';
  else
    insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, section_kind, page_from, page_to,
                                                 char_start, char_end, section_hash, text)
    select v_id, v_item.id, v_item.owner_agency_id, x.section_no, x.heading, coalesce(x.section_kind, 'other'), x.page_from, x.page_to,
           x.char_start, x.char_end, x.section_hash, case when v_store then x.text end
    from jsonb_to_recordset(coalesce(p -> 'sections', '[]')) as x (section_no int, heading text, section_kind text, page_from int, page_to int,
                                                                   char_start int, char_end int, section_hash text, text text);
  end if;
  update public.grant_knowledge_items i set current_version_id = v_id where i.id = v_item.id;
  return v_id;
end;
$$;
revoke execute on function public.grant_knowledge_version_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_knowledge_version_save(jsonb) to service_role;

-- A grant's own document (the fetcher registers its attachments, official page and more-information page, Task 7). p: opportunity_id,
-- source_url, title, data_origin, retrieved_from (required); doc_type (default other), freshness_days. A federal body's host enters as
-- public_domain_us_gov with no quote limit (text stored, not reviewed); any other host, a state or city .gov site too, as link_only with
-- 30-word quotes and no text (ruling P3-12; the rule of autoLicence in knowledge/licence.ts). The item copies the grant's owner. An item
-- already registered for that owner and address is returned unchanged.
create function public.grant_knowledge_item_auto(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner bigint;
  v_url text := btrim(p ->> 'source_url');
  v_host text := private.grant_knowledge_host(btrim(p ->> 'source_url'));
  v_federal boolean;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'opportunity_id', 'source_url', 'title', 'doc_type', 'freshness_days', 'data_origin', 'retrieved_from')) or v_host is null then
    raise exception 'A grant''s document takes its grant, https address, title and origin.' using errcode = '22023';
  end if;
  select o.owner_agency_id into v_owner from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
  if not found then
    raise exception 'This grant was not found. Open the Grant Finder again.' using errcode = 'GR021';
  end if;
  v_federal := private.grant_knowledge_federal_host(v_host);

  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis,
                                            max_quote_words, evidence_label, freshness_days, data_origin, retrieved_from)
  values (v_owner, 'program', (p ->> 'opportunity_id')::bigint, coalesce(p ->> 'doc_type', 'other'), btrim(p ->> 'title'), v_url,
          case when v_federal then 'public_domain_us_gov' else 'link_only' end,
          case when v_federal then '17 U.S.C. 105; federal notice from ' || v_host else 'Not a federal work (' || v_host || '): link only' end,
          case when v_federal then null else 30 end, 'verified', (p ->> 'freshness_days')::int, p ->> 'data_origin', p ->> 'retrieved_from')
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

-- Every fetch attempt (ok, not_modified or the failure code): when, what came back and the next scheduled check (none without freshness_days).
create function public.grant_knowledge_item_checked(p_item_id bigint, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.grant_knowledge_items i
  set last_checked_at = now(), last_check_code = p_code, next_check_at = now() + make_interval(days => i.freshness_days)
  where i.id = p_item_id;
  if not found then
    raise exception 'No such knowledge item.' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.grant_knowledge_item_checked(bigint, text) from public, anon, authenticated;
grant execute on function public.grant_knowledge_item_checked(bigint, text) to service_role;

-- ---------------------------------------------------------------- who reads

alter table public.grant_knowledge_items enable row level security;
alter table public.grant_knowledge_versions enable row level security;
alter table public.grant_knowledge_sections enable row level security;
revoke all on public.grant_knowledge_items, public.grant_knowledge_versions, public.grant_knowledge_sections from public, anon, authenticated, service_role;
grant select on public.grant_knowledge_items, public.grant_knowledge_versions, public.grant_knowledge_sections to authenticated, service_role;
-- shared rows: any agency member (after MFA); an agency's rows: its members only; an item of a grant also needs the grant's own rule
create policy grant_knowledge_items_select on public.grant_knowledge_items for select to authenticated
  using (((owner_agency_id is null and (select private.is_any_agency_member()))
          or owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))))
         and (opportunity_id is null or exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)));
create policy grant_knowledge_versions_select on public.grant_knowledge_versions for select to authenticated
  using ((owner_agency_id is null and (select private.is_any_agency_member()))
         or owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))));
create policy grant_knowledge_sections_select on public.grant_knowledge_sections for select to authenticated
  using ((owner_agency_id is null and (select private.is_any_agency_member()))
         or owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))));
-- No write policy: the functions above (security definer) write.
