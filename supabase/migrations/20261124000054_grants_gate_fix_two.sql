-- Grant intelligence Phase 3 Task 18a, fix round 1 (task-18a-review.md; ruling T18a-a). 20261124000053 is unchanged; each function
-- re-created here carries its latest full body with only the change named, its security settings, revokes and grants.
--  * Minor 2 (spec §7.2: a link_only item keeps "None from the source"): private.grant_ai_rule_cite (as 20261124000053) reads a link-only
--    item's max_quote_words as 0 when it is null, so a quote from one with no recorded limit is refused (GR032), as from a member-added one.
--  * Fixture isolation: public.grant_award_links_rebuild (as 20261124000042) links a fixture award only to a fixture grant, and any other
--    award never to a fixture grant, so the seed's award records never feed a live grant's patterns, nor live records a test grant's. Live
--    and simulated rows still link to each other, as before.

-- ---------------------------------------------------------------- Minor 2: no recorded limit on a link-only item counts as 0

-- As 20261124000053; new: on the link-only path a null max_quote_words counts as 0.
create or replace function private.grant_ai_rule_cite(p_funder_id bigint, p_opportunity_id bigint, p_agency_id bigint, p_rule text, p_item_id bigint,
                                                      p_section_id bigint, p_quote text, p_disclosure_text text)
returns table (item_id bigint, section_id bigint, source_url text, attested boolean)
language plpgsql stable set search_path = ''
as $$
declare
  v_quote text := nullif(private.grant_fold(p_quote), '');
  v_disclosure text := private.grant_fold(p_disclosure_text);
  v_target_live boolean;
  v_item public.grant_knowledge_items;
begin
  if (v_quote is not null and (char_length(v_quote) < 30 or cardinality(string_to_array(v_quote, ' ')) < 4))
     or (v_disclosure is not null and (char_length(v_disclosure) < 30 or cardinality(string_to_array(v_disclosure, ' ')) < 4)) then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;
  v_target_live := coalesce((select f.data_origin = 'live' from public.grant_funders f where f.id = p_funder_id),
                            (select o.data_origin = 'live' from public.grant_opportunities o where o.id = p_opportunity_id), true);
  select i.* into v_item
  from public.grant_knowledge_items i
  left join public.grant_knowledge_versions v on v.id = i.current_version_id
  where i.id = coalesce(p_item_id, (select s.item_id from public.grant_knowledge_sections s where s.id = p_section_id))
    and i.source_url is not null and i.superseded_by is null and i.revoked_at is null
    and i.licence_status <> 'excluded' and i.doc_type <> 'sample_application' and i.evidence_label <> 'reported'
    and (i.owner_agency_id is null or i.owner_agency_id = p_agency_id)
    and case when p_opportunity_id is not null then i.opportunity_id = p_opportunity_id
             else i.opportunity_id is null and i.scope in ('global', 'funder') and i.funder_id = any (public.grant_funder_chain(p_funder_id)) end
    and (not v_target_live or (i.data_origin = 'live' and coalesce(v.data_origin, 'live') = 'live'));
  if not found then
    raise exception 'These words were not found in the stored text of the official document. Copy the sentence exactly as it is written.'
      using errcode = 'GR031';
  end if;

  if v_item.licence_status = 'link_only' then
    if p_rule not in ('prohibited', 'no_substantial_ai') or p_disclosure_text is not null then
      raise exception 'This document''s text is not stored, so the quote cannot be checked. Only a rule that limits AI can be recorded from it.'
        using errcode = 'GR048';
    end if;
    -- Gate 3A I-1: an attested quote stays within the item's word limit too (0 for a link-only document a member added, and when none is
    -- recorded: Task 18a fix round 1)
    if v_quote is not null and cardinality(string_to_array(v_quote, ' ')) > coalesce(v_item.max_quote_words, 0) then
      raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
    end if;
    return query select v_item.id, null::bigint, v_item.source_url, true;
    return;
  end if;
  if v_quote is null then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;

  -- carry 5: the licence lets us quote it, and the quoted words stay within its limit (words as the fold leaves them, one space apart)
  if not private.grant_knowledge_allows(v_item, 'quote')
     or (v_item.max_quote_words is not null
         and (cardinality(string_to_array(v_quote, ' ')) > v_item.max_quote_words
              or (v_disclosure is not null and cardinality(string_to_array(v_disclosure, ' ')) > v_item.max_quote_words))) then
    raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
  end if;

  if not exists (select 1 from public.grant_knowledge_sections s
                 where s.id = p_section_id and s.item_id = v_item.id and s.version_id = v_item.current_version_id and s.text is not null
                   and private.grant_ai_quote_in(s.text, p_quote))
     or (p_disclosure_text is not null and not exists (
           select 1 from public.grant_knowledge_sections s
           where s.item_id = v_item.id and s.version_id = v_item.current_version_id and s.text is not null
             and private.grant_ai_quote_in(s.text, p_disclosure_text))) then
    raise exception 'These words were not found in the stored text of the official document. Copy the sentence exactly as it is written.'
      using errcode = 'GR031';
  end if;
  return query select v_item.id, p_section_id, v_item.source_url, false;
end;
$$;
revoke execute on function private.grant_ai_rule_cite(bigint, bigint, bigint, text, bigint, bigint, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- fixture isolation: test data links only to test data

-- As 20261124000042; new: an award and a grant are linked only when both are fixtures or neither is.
create or replace function public.grant_award_links_rebuild(p_opportunity_id bigint) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  with g as (
    select o.id, o.owner_agency_id, o.opportunity_number, private.grant_normalize_opportunity_number(o.opportunity_number) as num,
           o.assistance_listings, coalesce(public.grant_funder_descendants(public.grant_funder_of(o.id)), '{}') as funders, o.data_origin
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
      -- Task 18a fix round 1: a fixture award only with a fixture grant, and any other award never with one
      and (a.data_origin = 'fixture') = (g.data_origin = 'fixture')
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
