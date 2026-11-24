-- Grant intelligence Phase 3 Task 10 (spec §4.3, §7.4, §9.2; F4, ruling P7; rulings P3-12, T10-a, T10-b, T10-c): public award records.
--  * grant_awards: one row per award (USAspending's generated_unique_award_id). Organisations only: no description, abstract, person name,
--    email or phone column. recipient_classes from a closed list (empty: the source gave none); raw at most 50,000 bytes; content_hash the
--    database's own; search over title (A), recipient name (B) and keywords (C). Origin guard GR008. Select: any agency member.
--  * grant_award_links: an award linked to a grant, exact (the same opportunity number) or program (a shared Assistance Listing and the
--    grant's funder or a child of it). owner_agency_id is the grant's; select also applies the grant's own rule. Written only by
--    grant_award_links_rebuild.
--  * grant_award_listings: per Assistance Listing, when its awards were listed and their detail read, and whether the set was capped at
--    500. Origin guard GR008. Select: any agency member.
--  * Service role: grant_award_upsert, grant_award_enrich, grant_award_listing_done, grant_award_links_rebuild.
--  * grant_award_search: security invoker, so RLS applies to the caller.

-- ---------------------------------------------------------------- helpers (SQL only)

-- T10-a, as Task 11's normalizeOpportunityNumber: upper case, a leading agency prefix (letters then a space) dropped, every space removed;
-- empty is null. 'NSF 24-580' and ' 24-580 ' give '24-580'; 'pa-24-245' gives 'PA-24-245'.
create function private.grant_normalize_opportunity_number(p text) returns text
language sql immutable set search_path = ''
as $$
  select nullif(regexp_replace(regexp_replace(upper(p), '^\s*[A-Z]+\s+', ''), '\s', '', 'g'), '');
$$;

-- The link rule of spec §9.2, as Task 13's linkLevel (the same case table tests both): equal normalized numbers are exact; otherwise a
-- shared listing with the award's funder among the grant's funder and its descendants is program; anything else is not linked (null).
create function private.grant_award_link_level(p_award_number text, p_award_listings text[], p_award_funder_id bigint,
                                               p_grant_number text, p_grant_listings text[], p_grant_funder_ids bigint[]) returns text
language sql immutable set search_path = ''
as $$
  select case
    when private.grant_normalize_opportunity_number(p_award_number) = private.grant_normalize_opportunity_number(p_grant_number) then 'exact'
    when p_award_listings && p_grant_listings and p_award_funder_id = any (p_grant_funder_ids) then 'program'
  end;
$$;

-- array_to_string is only stable; the generated search column needs an immutable expression (text[] always prints the same)
create function private.grant_award_words(p text[]) returns text
language sql immutable set search_path = ''
as $$ select array_to_string(p, ' ') $$;

revoke execute on function private.grant_normalize_opportunity_number(text),
  private.grant_award_link_level(text, text[], bigint, text, text[], bigint[]), private.grant_award_words(text[])
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- tables

create table public.grant_awards (
  id bigint generated always as identity primary key,
  source_id text not null unique check (char_length(btrim(source_id)) between 1 and 200),
  award_number text check (char_length(award_number) <= 200),
  opportunity_number text check (char_length(opportunity_number) <= 200), -- normalized; known after the detail call
  funder_id bigint references public.grant_funders (id),
  awarding_agency text check (char_length(awarding_agency) <= 500),
  awarding_sub_agency text check (char_length(awarding_sub_agency) <= 500),
  assistance_listings text[] not null default '{}',
  recipient_name text check (char_length(recipient_name) <= 500),
  recipient_uei text check (char_length(recipient_uei) <= 50),
  recipient_state text check (recipient_state ~ '^[A-Z]{2}$'),
  recipient_city text check (char_length(recipient_city) <= 200),
  place_state text check (place_state ~ '^[A-Z]{2}$'),
  recipient_classes text[] not null default '{}'
    check (recipient_classes <@ array['small_business', 'for_profit', 'nonprofit', 'higher_education', 'government', 'tribal', 'individual']),
  detail_retrieved_at timestamptz,
  title text check (char_length(title) <= 2000),
  keywords text[] not null default '{}',
  activity_code text check (char_length(activity_code) <= 20),
  program_element text check (char_length(program_element) <= 200),
  enriched_from text[] not null default '{}' check (enriched_from <@ array['nih_reporter', 'nsf_awards']),
  amount_obligated_cents bigint, -- a de-obligation is negative, kept as given
  amount_total_cents bigint,
  fiscal_year int check (fiscal_year between 1900 and 2200),
  award_date date,
  start_date date,
  end_date date,
  award_type text check (award_type in ('02', '03', '04', '05')),
  official_url text not null check (official_url ~ '^https://[^[:space:]]+$' and char_length(official_url) <= 2000),
  raw jsonb check (octet_length(raw::text) <= 50000), -- AWARD_RAW_MAX_BYTES; capAwardRaw cuts it first
  content_hash text not null,
  source_updated_at timestamptz,
  retrieved_at timestamptz not null default now(),
  retrieved_from text not null check (char_length(retrieved_from) between 1 and 500),
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  search tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(recipient_name, '')), 'B')
    || setweight(to_tsvector('english', private.grant_award_words(keywords)), 'C')) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index grant_awards_search_idx on public.grant_awards using gin (search);
create index grant_awards_listings_idx on public.grant_awards using gin (assistance_listings);
create index grant_awards_opportunity_number_idx on public.grant_awards (opportunity_number);
create index grant_awards_award_number_idx on public.grant_awards (award_number);
create index grant_awards_funder_idx on public.grant_awards (funder_id);
create trigger set_updated_at before update on public.grant_awards for each row execute function private.set_updated_at();

create table public.grant_award_links (
  id bigint generated always as identity primary key,
  award_id bigint not null references public.grant_awards (id) on delete cascade,
  opportunity_id bigint not null references public.grant_opportunities (id) on delete cascade,
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- the grant's
  match_level text not null check (match_level in ('exact', 'program')),
  basis jsonb not null default '{}' check (jsonb_typeof(basis) = 'object'), -- the fields that matched
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (award_id, opportunity_id)
);
create index grant_award_links_opportunity_idx on public.grant_award_links (opportunity_id);
create index grant_award_links_owner_agency_idx on public.grant_award_links (owner_agency_id);
create trigger set_updated_at before update on public.grant_award_links for each row execute function private.set_updated_at();

create table public.grant_award_listings (
  id bigint generated always as identity primary key,
  listing text not null unique check (listing ~ '^[0-9]{2}\.[0-9]{3}$'),
  listed_at timestamptz, -- "Award numbers as of <date>"
  detail_done_at timestamptz, -- the 30-day refresh rule reads it
  capped boolean not null default false, -- more than 500 awards existed: numbers say "the 500 most recent award records retrieved"
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  retrieved_from text not null check (char_length(retrieved_from) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on public.grant_award_listings for each row execute function private.set_updated_at();

-- the content hash is the database's own: sha-256 over the record's fields and data_origin (not its id, raw, search or timestamps), as
-- jsonb with instants in UTC, so the same record read again keeps its hash
create function private.grant_award_hash_set() returns trigger
language plpgsql set search_path = '' set timezone to 'UTC'
as $$
begin
  new.content_hash := encode(sha256(convert_to((to_jsonb(new) - array['id', 'content_hash', 'raw', 'search', 'retrieved_at', 'retrieved_from',
                                                                       'detail_retrieved_at', 'created_at', 'updated_at'])::text, 'UTF8')), 'hex');
  return new;
end;
$$;
revoke execute on function private.grant_award_hash_set() from public, anon, authenticated, service_role;
create trigger grant_awards_hash before insert or update on public.grant_awards for each row execute function private.grant_award_hash_set();

-- F4: test data only from the seed scripts (the pattern of private.grant_opportunity_origin_guard)
create function private.grant_award_origin_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if coalesce(current_setting('app.grants_seed', true), '') <> 'on' then
    raise exception 'Test data can only be written by the seed scripts.' using errcode = 'GR008';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_award_origin_guard() from public, anon, authenticated, service_role;
create trigger grant_awards_origin_guard before insert or update of data_origin on public.grant_awards
  for each row when (new.data_origin = 'fixture') execute function private.grant_award_origin_guard();
create trigger grant_award_listings_origin_guard before insert or update of data_origin on public.grant_award_listings
  for each row when (new.data_origin = 'fixture') execute function private.grant_award_origin_guard();

alter table public.grant_awards enable row level security;
alter table public.grant_award_links enable row level security;
alter table public.grant_award_listings enable row level security;
revoke all on public.grant_awards, public.grant_award_links, public.grant_award_listings from public, anon, authenticated, service_role;
grant select on public.grant_awards, public.grant_award_links, public.grant_award_listings to authenticated, service_role;
create policy grant_awards_select on public.grant_awards for select to authenticated using ((select private.is_any_agency_member()));
create policy grant_award_listings_select on public.grant_award_listings for select to authenticated using ((select private.is_any_agency_member()));
-- a link to an agency's private grant: that agency's members only, and always the grant's own rule
create policy grant_award_links_select on public.grant_award_links for select to authenticated
  using (((owner_agency_id is null and (select private.is_any_agency_member()))
          or owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))))
         and exists (select 1 from public.grant_opportunities o where o.id = opportunity_id));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- service-role writers (P7)

-- Writes one USAspending award and returns its id and whether it is new. A list upsert needs data_origin and retrieved_from; a key it
-- leaves out keeps its stored value, and the detail fields are not stored from it (a list page never blanks what the detail call wrote).
-- With detail: true it takes only the detail fields (opportunity_number, normalized; recipient_classes, place_state, amount_total_cents,
-- start_date, end_date) for a stored award, and sets detail_retrieved_at. When data_origin changes the row is replaced whole (F4, as
-- grant_opportunity_upsert). funder_id comes from grant_funder_codes by (usaspending, awarding_sub_agency), then (usaspending,
-- awarding_agency). 22023 for an unknown key or a missing origin, P0002 for the detail of an award not stored, GR008 for a fixture outside
-- the seed, 23502 and 23514 as the table's checks.
create function public.grant_award_upsert(p jsonb) returns table (id bigint, created boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_list_keys text[] := array['award_number', 'awarding_agency', 'awarding_sub_agency', 'assistance_listings', 'recipient_name', 'recipient_uei',
                              'recipient_state', 'recipient_city', 'title', 'amount_obligated_cents', 'fiscal_year', 'award_date', 'award_type',
                              'official_url', 'raw', 'source_updated_at', 'data_origin', 'retrieved_from'];
  v_detail_keys text[] := array['opportunity_number', 'recipient_classes', 'place_state', 'amount_total_cents', 'start_date', 'end_date'];
  v_detail boolean;
  v_bad text;
  v_exists boolean;
  v_old public.grant_awards;
  v_new public.grant_awards;
  v_id bigint;
begin
  if p is null or jsonb_typeof(p) <> 'object' or nullif(btrim(p ->> 'source_id'), '') is null then
    raise exception 'An award is a JSON object with its source id.' using errcode = '22023';
  end if;
  v_detail := coalesce((p ->> 'detail')::boolean, false);
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['source_id', 'detail'] || v_detail_keys || case when v_detail then '{}'::text[] else v_list_keys end) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  if not v_detail and (p ->> 'data_origin' is null or p ->> 'retrieved_from' is null) then
    raise exception 'An award needs its data origin and the origin it was fetched from.' using errcode = '22023';
  end if;

  loop
    select * into v_old from public.grant_awards a where a.source_id = p ->> 'source_id' for update;
    v_exists := found;
    if v_detail then
      if not v_exists then
        raise exception 'No such award.' using errcode = 'P0002';
      end if;
      v_new := jsonb_populate_record(v_old, p - 'detail');
      v_new.detail_retrieved_at := now();
    elsif v_exists and v_old.data_origin = p ->> 'data_origin' then
      v_new := jsonb_populate_record(v_old, p - 'detail' - v_detail_keys);
      v_new.retrieved_at := now();
    else
      -- a new award, or one whose origin changes: nothing of the stored row survives (the detail is read again)
      v_new := jsonb_populate_record(null::public.grant_awards,
                 '{"assistance_listings": [], "recipient_classes": [], "keywords": [], "enriched_from": []}'::jsonb || (p - 'detail' - v_detail_keys));
      v_new.retrieved_at := now();
    end if;
    v_new.opportunity_number := private.grant_normalize_opportunity_number(v_new.opportunity_number);
    v_new.funder_id := coalesce(
      (select c.funder_id from public.grant_funder_codes c where c.source_key = 'usaspending' and c.code = v_new.awarding_sub_agency),
      (select c.funder_id from public.grant_funder_codes c where c.source_key = 'usaspending' and c.code = v_new.awarding_agency));
    v_id := v_old.id;
    exit when v_exists;
    -- the row's required columns first (checks and the origin guard run on them), then the update below writes every field
    insert into public.grant_awards as a (source_id, official_url, retrieved_from, data_origin, content_hash)
    values (v_new.source_id, v_new.official_url, v_new.retrieved_from, v_new.data_origin, '')
    on conflict (source_id) do nothing
    returning a.id into v_id;
    exit when v_id is not null;
    -- another writer added it between the two statements: merge into that row
  end loop;

  update public.grant_awards a
  set award_number = v_new.award_number, opportunity_number = v_new.opportunity_number, funder_id = v_new.funder_id,
      awarding_agency = v_new.awarding_agency, awarding_sub_agency = v_new.awarding_sub_agency, assistance_listings = v_new.assistance_listings,
      recipient_name = v_new.recipient_name, recipient_uei = v_new.recipient_uei, recipient_state = v_new.recipient_state,
      recipient_city = v_new.recipient_city, place_state = v_new.place_state, recipient_classes = v_new.recipient_classes,
      detail_retrieved_at = v_new.detail_retrieved_at, title = v_new.title, keywords = v_new.keywords, activity_code = v_new.activity_code,
      program_element = v_new.program_element, enriched_from = v_new.enriched_from, amount_obligated_cents = v_new.amount_obligated_cents,
      amount_total_cents = v_new.amount_total_cents, fiscal_year = v_new.fiscal_year, award_date = v_new.award_date,
      start_date = v_new.start_date, end_date = v_new.end_date, award_type = v_new.award_type, official_url = v_new.official_url,
      raw = v_new.raw, source_updated_at = v_new.source_updated_at, retrieved_at = v_new.retrieved_at,
      retrieved_from = v_new.retrieved_from, data_origin = v_new.data_origin
  where a.id = v_id;
  return query select v_id, not v_exists;
end;
$$;
revoke execute on function public.grant_award_upsert(jsonb) from public, anon, authenticated;
grant execute on function public.grant_award_upsert(jsonb) to service_role;

-- Adds NIH RePORTER or NSF Award Search fields to every stored award with this award number: keywords, activity_code, program_element,
-- amount_total_cents (a key left out or null keeps the stored value) and the source in enriched_from (once). Never creates a row: false
-- when no award has the number. 22023 for an unknown key, no award number, or another source.
create function public.grant_award_enrich(p jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad text;
  v_n int;
begin
  if p is null or jsonb_typeof(p) <> 'object' or nullif(btrim(p ->> 'award_number'), '') is null
     or coalesce(p ->> 'source', '') not in ('nih_reporter', 'nsf_awards') then
    raise exception 'An addition names its award number and its source (nih_reporter or nsf_awards).' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k not in ('award_number', 'source', 'keywords', 'activity_code', 'program_element', 'amount_total_cents') limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  update public.grant_awards a
  set keywords = case when jsonb_typeof(p -> 'keywords') = 'array' then array(select jsonb_array_elements_text(p -> 'keywords')) else a.keywords end,
      activity_code = coalesce(p ->> 'activity_code', a.activity_code),
      program_element = coalesce(p ->> 'program_element', a.program_element),
      amount_total_cents = coalesce((p ->> 'amount_total_cents')::bigint, a.amount_total_cents),
      enriched_from = case when (p ->> 'source') = any (a.enriched_from) then a.enriched_from else a.enriched_from || (p ->> 'source') end
  where a.award_number = p ->> 'award_number';
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;
revoke execute on function public.grant_award_enrich(jsonb) from public, anon, authenticated;
grant execute on function public.grant_award_enrich(jsonb) to service_role;

-- Rebuilds one grant's award links by the rule of private.grant_award_link_level: the candidates are the awards sharing one of its
-- listings or carrying its number; a link that no longer matches is removed, a new one added, a changed one updated, an unchanged one kept.
-- The grant's funders are its funder (grant_funder_of) and that funder's descendants. Returns the grant's link count.
create function public.grant_award_links_rebuild(p_opportunity_id bigint) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  with g as (
    select o.id, o.owner_agency_id, o.opportunity_number, private.grant_normalize_opportunity_number(o.opportunity_number) as num,
           o.assistance_listings, coalesce(public.grant_funder_descendants(public.grant_funder_of(o.id)), '{}') as funders
    from public.grant_opportunities o where o.id = p_opportunity_id
  ),
  m as (
    select a.id as award_id, g.id as opportunity_id, g.owner_agency_id,
           private.grant_award_link_level(a.opportunity_number, a.assistance_listings, a.funder_id, g.opportunity_number, g.assistance_listings,
                                          g.funders) as level,
           g.num, a.funder_id,
           array(select x from unnest(a.assistance_listings) x intersect select y from unnest(g.assistance_listings) y order by 1) as shared
    from g join public.grant_awards a on a.assistance_listings && g.assistance_listings or a.opportunity_number = g.num
  ),
  k as (
    select m.award_id, m.opportunity_id, m.owner_agency_id, m.level,
           case m.level when 'exact' then jsonb_build_object('opportunity_number', m.num)
                        else jsonb_build_object('assistance_listings', to_jsonb(m.shared), 'funder_id', m.funder_id) end as basis
    from m where m.level is not null
  ),
  gone as (
    delete from public.grant_award_links l
    where l.opportunity_id = p_opportunity_id and not exists (select 1 from k where k.award_id = l.award_id)
  ),
  put as (
    insert into public.grant_award_links as l (award_id, opportunity_id, owner_agency_id, match_level, basis)
    select k.award_id, k.opportunity_id, k.owner_agency_id, k.level, k.basis from k
    on conflict (award_id, opportunity_id) do update
      set owner_agency_id = excluded.owner_agency_id, match_level = excluded.match_level, basis = excluded.basis
      where (l.owner_agency_id, l.match_level, l.basis) is distinct from (excluded.owner_agency_id, excluded.match_level, excluded.basis)
  )
  select count(*) into v_n from k;
  return v_n;
end;
$$;
revoke execute on function public.grant_award_links_rebuild(bigint) from public, anon, authenticated;
grant execute on function public.grant_award_links_rebuild(bigint) to service_role;

-- The last award job of a listing (T10-c): records listed_at (p.listed_at, an instant with its offset, else now), detail_done_at (now),
-- capped, data_origin and retrieved_from, then rebuilds the links of every grant holding the listing (in its Assistance Listings).
-- 22023 for an unknown key, a listing that is not NN.NNN, a capped that is not true or false, or a missing origin; GR008 for a fixture
-- outside the seed.
create function public.grant_award_listing_done(p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad text;
  v_grant bigint;
begin
  if p is null or jsonb_typeof(p) <> 'object' or coalesce(p ->> 'listing', '') !~ '^[0-9]{2}\.[0-9]{3}$'
     or jsonb_typeof(p -> 'capped') is distinct from 'boolean' or p ->> 'data_origin' is null or p ->> 'retrieved_from' is null then
    raise exception 'A finished listing names its listing (NN.NNN), whether it was capped, its data origin and where it was fetched from.'
      using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k where k not in ('listing', 'capped', 'data_origin', 'retrieved_from', 'listed_at') limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['listed_at']);
  insert into public.grant_award_listings as l (listing, listed_at, detail_done_at, capped, data_origin, retrieved_from)
  values (p ->> 'listing', coalesce((p ->> 'listed_at')::timestamptz, now()), now(), (p ->> 'capped')::boolean, p ->> 'data_origin',
          p ->> 'retrieved_from')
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

-- ---------------------------------------------------------------- search (spec §7.4)

-- websearch_to_tsquery over grant_awards.search (title A, recipient B, keywords C), ranked by ts_rank_cd, then newest. Filters:
-- funder_id (the funder and its children), assistance_listing, fiscal_year, recipient_state, recipient_class. The query is cut at 200
-- characters (as searchAwards cuts it); a blank one finds nothing. Security invoker with an SQL-standard body, as grant_knowledge_search.
create function public.grant_award_search(p_query text, p_filters jsonb default '{}'::jsonb, p_limit int default 20)
returns table (award_id bigint, award_number text, title text, recipient_name text, recipient_state text, recipient_classes text[],
               amount_obligated_cents bigint, fiscal_year int, award_date date, assistance_listings text[], funder_id bigint, official_url text,
               retrieved_at timestamptz, data_origin text)
language sql stable security invoker set search_path = ''
begin atomic
  with args as (
    select websearch_to_tsquery('english', left(coalesce(p_query, ''), 200)) as q, coalesce(p_filters, '{}'::jsonb) as f
  )
  select a.id, a.award_number, a.title, a.recipient_name, a.recipient_state, a.recipient_classes, a.amount_obligated_cents, a.fiscal_year,
         a.award_date, a.assistance_listings, a.funder_id, a.official_url, a.retrieved_at, a.data_origin
  from args x
  join public.grant_awards a on a.search @@ x.q
  where btrim(left(coalesce(p_query, ''), 200)) <> ''
    and (x.f ->> 'funder_id' is null or a.funder_id = any (public.grant_funder_descendants((x.f ->> 'funder_id')::bigint)))
    and (x.f ->> 'assistance_listing' is null or (x.f ->> 'assistance_listing') = any (a.assistance_listings))
    and (x.f ->> 'fiscal_year' is null or a.fiscal_year = (x.f ->> 'fiscal_year')::int)
    and (x.f ->> 'recipient_state' is null or a.recipient_state = x.f ->> 'recipient_state')
    and (x.f ->> 'recipient_class' is null or (x.f ->> 'recipient_class') = any (a.recipient_classes))
  order by ts_rank_cd(a.search, x.q) desc, a.award_date desc nulls last, a.id
  limit greatest(1, least(coalesce(p_limit, 20), 100));
end;
revoke execute on function public.grant_award_search(text, jsonb, int) from public, anon, service_role;
grant execute on function public.grant_award_search(text, jsonb, int) to authenticated;
