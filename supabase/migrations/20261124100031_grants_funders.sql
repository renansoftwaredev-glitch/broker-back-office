-- Grant intelligence Phase 3 Task 4 (spec §4.1; F4, ruling P7): funding bodies and how each source names them.
--  * grant_funders: funder_key '<area>:<slug>', kind, parent (no self-parent, no cycle), data_origin and retrieved_from not null, origin
--    guard (GR008). Select: any agency member. Seeded live: us:nsf, us:hhs and us:hhs-nih (under us:hhs).
--  * grant_funder_codes: (source_key, code) -> funder; seeded for Grants.gov and USAspending.
--  * Service role: grant_funder_upsert(jsonb) and grant_funder_code_set(source_key, code, funder_id).
--  * grant_funder_chain, grant_funder_descendants, grant_funder_of: security invoker, so they read what the caller may read.

create table public.grant_funders (
  id bigint generated always as identity primary key,
  funder_key text not null unique check (funder_key ~ '^[a-z]{2,4}:[a-z0-9-]{2,60}$'),
  name text not null check (char_length(btrim(name)) between 1 and 300),
  kind text not null check (kind in ('federal_agency', 'federal_subagency', 'state_agency', 'local_government', 'economic_development',
                                     'workforce_board', 'foundation', 'corporation', 'association', 'other')),
  parent_funder_id bigint references public.grant_funders (id) check (parent_funder_id <> id),
  jurisdiction text check (jurisdiction ~ '^[A-Z]{2}$'),
  website_url text check (website_url ~ '^https://[^[:space:]]+$' and char_length(website_url) <= 2000),
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  retrieved_from text not null check (char_length(retrieved_from) between 1 and 500),
  created_by uuid, -- null = the worker; no foreign key, the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index grant_funders_parent_idx on public.grant_funders (parent_funder_id);
create trigger set_updated_at before update on public.grant_funders for each row execute function private.set_updated_at();

create table public.grant_funder_codes (
  id bigint generated always as identity primary key,
  source_key text not null references public.grant_sources (key),
  code text not null check (char_length(btrim(code)) between 1 and 200),
  funder_id bigint not null references public.grant_funders (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_key, code)
);
create index grant_funder_codes_funder_idx on public.grant_funder_codes (funder_id);
create trigger set_updated_at before update on public.grant_funder_codes for each row execute function private.set_updated_at();

-- a parent chain never loops: the new parent's ancestors must not hold the row itself (a self-parent is the column check)
create function private.grant_funder_cycle_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.parent_funder_id is not null and exists (
    with recursive up (id) as (
      select new.parent_funder_id
      union
      select f.parent_funder_id from public.grant_funders f join up on f.id = up.id where f.parent_funder_id is not null)
    select 1 from up where id = new.id) then
    raise exception 'A funder cannot be its own ancestor.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_funder_cycle_guard() from public, anon, authenticated, service_role;
create trigger grant_funders_cycle_guard before update of parent_funder_id on public.grant_funders
  for each row execute function private.grant_funder_cycle_guard();

-- F4: test data only from the seed scripts (the pattern of private.grant_opportunity_origin_guard)
create function private.grant_funder_origin_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if coalesce(current_setting('app.grants_seed', true), '') <> 'on' then
    raise exception 'Test data can only be written by the seed scripts.' using errcode = 'GR008';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_funder_origin_guard() from public, anon, authenticated, service_role;
create trigger grant_funders_origin_guard before insert or update of data_origin on public.grant_funders
  for each row when (new.data_origin = 'fixture') execute function private.grant_funder_origin_guard();

alter table public.grant_funders enable row level security;
alter table public.grant_funder_codes enable row level security;
revoke all on public.grant_funders, public.grant_funder_codes from public, anon, authenticated, service_role;
grant select on public.grant_funders, public.grant_funder_codes to authenticated, service_role;
create policy grant_funders_select on public.grant_funders for select to authenticated using ((select private.is_any_agency_member()));
create policy grant_funder_codes_select on public.grant_funder_codes for select to authenticated using ((select private.is_any_agency_member()));

-- ---------------------------------------------------------------- seed (live: the agencies' own sites)

insert into public.grant_funders (funder_key, name, kind, website_url, data_origin, retrieved_from) values
  ('us:nsf', 'National Science Foundation', 'federal_agency', 'https://www.nsf.gov', 'live', 'https://www.nsf.gov'),
  ('us:hhs', 'Department of Health and Human Services', 'federal_agency', 'https://www.hhs.gov', 'live', 'https://www.hhs.gov');
insert into public.grant_funders (funder_key, name, kind, parent_funder_id, website_url, data_origin, retrieved_from)
  select 'us:hhs-nih', 'National Institutes of Health', 'federal_subagency', id, 'https://www.nih.gov', 'live', 'https://www.nih.gov'
  from public.grant_funders where funder_key = 'us:hhs';
insert into public.grant_funder_codes (source_key, code, funder_id)
  select v.s, v.c, f.id from (values
    ('grants_gov', 'NSF', 'us:nsf'), ('grants_gov', 'HHS-NIH11', 'us:hhs-nih'), ('grants_gov', 'HHS', 'us:hhs'),
    ('usaspending', 'National Institutes of Health', 'us:hhs-nih'), ('usaspending', 'National Science Foundation', 'us:nsf')) v (s, c, k)
  join public.grant_funders f on f.funder_key = v.k;

-- ---------------------------------------------------------------- service-role writers (P7)

-- p: funder_key, name, kind, data_origin, retrieved_from (required); parent_funder_id, jurisdiction, website_url. An existing key keeps its
-- origin and takes the given fields (a missing optional one keeps the stored value). Returns the funder's id.
create function public.grant_funder_upsert(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'funder_key', 'name', 'kind', 'parent_funder_id', 'jurisdiction', 'website_url', 'data_origin', 'retrieved_from')) then
    raise exception 'A funder takes only its key, name, kind, parent, jurisdiction, website and origin.' using errcode = '22023';
  end if;
  insert into public.grant_funders (funder_key, name, kind, parent_funder_id, jurisdiction, website_url, data_origin, retrieved_from)
  values (p ->> 'funder_key', p ->> 'name', p ->> 'kind', (p ->> 'parent_funder_id')::bigint, p ->> 'jurisdiction', p ->> 'website_url',
          p ->> 'data_origin', p ->> 'retrieved_from')
  on conflict (funder_key) do update set
    name = excluded.name, kind = excluded.kind,
    parent_funder_id = coalesce(excluded.parent_funder_id, public.grant_funders.parent_funder_id),
    jurisdiction = coalesce(excluded.jurisdiction, public.grant_funders.jurisdiction),
    website_url = coalesce(excluded.website_url, public.grant_funders.website_url)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.grant_funder_upsert(jsonb) from public, anon, authenticated;
grant execute on function public.grant_funder_upsert(jsonb) to service_role;

create function public.grant_funder_code_set(p_source_key text, p_code text, p_funder_id bigint) returns void
language sql security definer set search_path = ''
as $$
  insert into public.grant_funder_codes (source_key, code, funder_id) values (p_source_key, p_code, p_funder_id)
  on conflict (source_key, code) do update set funder_id = excluded.funder_id;
$$;
revoke execute on function public.grant_funder_code_set(text, text, bigint) from public, anon, authenticated;
grant execute on function public.grant_funder_code_set(text, text, bigint) to service_role;

-- ---------------------------------------------------------------- readers (security invoker)

-- The funder and every ancestor, nearest first (the depth bound only guards a loop the cycle trigger already refuses).
create function public.grant_funder_chain(p_funder_id bigint) returns bigint[]
language sql stable security invoker set search_path = ''
as $$
  with recursive up (id, parent_id, depth) as (
    select f.id, f.parent_funder_id, 0 from public.grant_funders f where f.id = p_funder_id
    union all
    select f.id, f.parent_funder_id, up.depth + 1 from public.grant_funders f join up on f.id = up.parent_id where up.depth < 20)
  select array_agg(id order by depth) from up;
$$;
revoke execute on function public.grant_funder_chain(bigint) from public, anon;
grant execute on function public.grant_funder_chain(bigint) to authenticated, service_role;

-- The funder and every child, by a recursive query.
create function public.grant_funder_descendants(p_funder_id bigint) returns bigint[]
language sql stable security invoker set search_path = ''
as $$
  with recursive down (id, depth) as (
    select f.id, 0 from public.grant_funders f where f.id = p_funder_id
    union all
    select f.id, down.depth + 1 from public.grant_funders f join down on f.parent_funder_id = down.id where down.depth < 20)
  select array_agg(id order by depth, id) from down;
$$;
revoke execute on function public.grant_funder_descendants(bigint) from public, anon;
grant execute on function public.grant_funder_descendants(bigint) to authenticated, service_role;

-- The grant's funder by (source_key, funder_code); Task 43a adds the fallback to grant_program_details.funder_id.
create function public.grant_funder_of(p_opportunity_id bigint) returns bigint
language sql stable security invoker set search_path = ''
as $$
  select c.funder_id from public.grant_opportunities o
  join public.grant_funder_codes c on c.source_key = o.source_key and c.code = o.funder_code
  where o.id = p_opportunity_id;
$$;
revoke execute on function public.grant_funder_of(bigint) from public, anon;
grant execute on function public.grant_funder_of(bigint) to authenticated, service_role;
