-- Grant intelligence Phase 3 Task 10, fix round 1 (task-10-review.md; rulings T10-d, T10-e, T10-f). 20261124000041 is unchanged; each
-- function re-created here carries its full body, security settings, revokes and grants.
--  * T10-d (I-1): grant_award_enrich requires data_origin and writes only awards of that origin, so a mock addition never touches a live row.
--  * T10-e (I-2, spec §5.1 "the newest 500 awards"): grant_award_listing_done requires listed_at, the start of that list pass. A link (exact
--    or program) is built only from an award of a listing's latest pass: one of its assistance_listings has a done listing row whose
--    listed_at is at or before the award's retrieved_at (a list upsert sets retrieved_at). grant_award_links_rebuild applies the rule, so
--    links to awards that dropped out of the latest pass are removed.
--  * T10-f (M-1): keywords must be a list of at most 100 strings of at most 100 characters each; anything else is refused (22023), never cut.

-- Adds NIH RePORTER or NSF Award Search fields to every stored award of the payload's data_origin with this award number: keywords,
-- activity_code, program_element, amount_total_cents (a key left out or null keeps the stored value) and the source in enriched_from
-- (once). Never creates a row: false when no award of that origin has the number. 22023 for an unknown key, no award number, another
-- source, no data origin, or keywords that are not a list of at most 100 strings of at most 100 characters.
create or replace function public.grant_award_enrich(p jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad text;
  v_n int;
begin
  if p is null or jsonb_typeof(p) <> 'object' or nullif(btrim(p ->> 'award_number'), '') is null
     or coalesce(p ->> 'source', '') not in ('nih_reporter', 'nsf_awards')
     or coalesce(p ->> 'data_origin', '') not in ('live', 'simulated', 'fixture') then
    raise exception 'An addition names its award number, its source (nih_reporter or nsf_awards) and its data origin.' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k not in ('award_number', 'source', 'data_origin', 'keywords', 'activity_code', 'program_element', 'amount_total_cents') limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  -- case keeps the order: the length is read only from a list (in parentheses, so its then does not end the if)
  if p -> 'keywords' is not null and (case when jsonb_typeof(p -> 'keywords') <> 'array' then true
                                           else jsonb_array_length(p -> 'keywords') > 100
                                                or exists (select 1 from jsonb_array_elements(p -> 'keywords') e
                                                           where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') > 100) end) then
    raise exception 'Keywords are a list of at most 100 terms of at most 100 characters each.' using errcode = '22023';
  end if;
  update public.grant_awards a
  set keywords = case when p -> 'keywords' is not null then array(select jsonb_array_elements_text(p -> 'keywords')) else a.keywords end,
      activity_code = coalesce(p ->> 'activity_code', a.activity_code),
      program_element = coalesce(p ->> 'program_element', a.program_element),
      amount_total_cents = coalesce((p ->> 'amount_total_cents')::bigint, a.amount_total_cents),
      enriched_from = case when (p ->> 'source') = any (a.enriched_from) then a.enriched_from else a.enriched_from || (p ->> 'source') end
  where a.award_number = p ->> 'award_number' and a.data_origin = p ->> 'data_origin';
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;
revoke execute on function public.grant_award_enrich(jsonb) from public, anon, authenticated;
grant execute on function public.grant_award_enrich(jsonb) to service_role;

-- Rebuilds one grant's award links by the rule of private.grant_award_link_level. The candidates are the awards of a listing's latest list
-- pass (T10-e) that share one of the grant's listings or carry its number. A link that no longer matches, or whose award dropped out of
-- the latest pass, is removed; a new one is added, a changed one updated, an unchanged one kept. The grant's funders are its funder
-- (grant_funder_of) and that funder's descendants. Returns the grant's link count.
create or replace function public.grant_award_links_rebuild(p_opportunity_id bigint) returns int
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
    -- read in a listing's latest pass: the pass started (listed_at) at or before the award was read
    where exists (select 1 from public.grant_award_listings l
                  where l.listing = any (a.assistance_listings) and l.detail_done_at is not null and l.listed_at <= a.retrieved_at)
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

-- The last award job of a listing (T10-c, T10-e): records listed_at (p.listed_at, the start of this list pass, an instant with its offset),
-- detail_done_at (now), capped, data_origin and retrieved_from, then rebuilds the links of every grant holding the listing (in its
-- Assistance Listings). 22023 for an unknown key, a listing that is not NN.NNN, a capped that is not true or false, a missing origin or
-- listed_at, or an instant without its offset; GR008 for a fixture outside the seed.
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
