-- Grant intelligence Phase 3 Task 8 (spec §7.2, §7.4, §15.6): the knowledge search. 20261115000500, 510, 520 and 700 are unchanged.
--  * public.grant_knowledge_search(p_query, p_filters, p_limit): security invoker, so row-level security decides what the caller reads (shared
--    items for any agency member, an agency's own for its members only). websearch_to_tsquery('english', p_query) on the current version's
--    sections, ranked by ts_rank_cd, best first. Only items retrievable for one of the caller's agencies (private.grant_knowledge_retrievable:
--    reviewed, not revoked, not expired, not reported, not excluded) are searched, and a superseded item only with include_superseded, always
--    with the title that replaced it. The headline (ts_headline, its matched words between chr(2) and chr(3)) is null unless the licence
--    allows `quote` and the section's text is stored; it is at most the item's max_quote_words (35 words without a limit).
--  * p_filters: funder_id (the funder and its parents: grant_funder_chain), opportunity_id, assistance_listing, doc_type[], section_kind[],
--    licence_status[], scope, include_superseded (default false). Other keys are ignored; the typed caller is searchKnowledge.
--  * The body is an SQL-standard one (begin atomic), so its names are bound when it is made and the caller needs no usage on private (the
--    precedent of public.calendar_slots); the two licence helpers it calls run as the caller, so authenticated may execute them.

grant execute on function private.grant_knowledge_allows(public.grant_knowledge_items, text) to authenticated; -- the search runs as the caller
grant execute on function private.grant_knowledge_retrievable(public.grant_knowledge_items, bigint) to authenticated;

create function public.grant_knowledge_search(p_query text, p_filters jsonb default '{}'::jsonb, p_limit int default 20)
returns table (section_id bigint, heading text, headline text, item_id bigint, title text, version_label text, licence_status text,
               source_url text, retrieved_at timestamptz, superseded_by_title text, data_origin text)
language sql stable security invoker set search_path = ''
begin atomic
  with args as (
    select websearch_to_tsquery('english', coalesce(p_query, '')) as q, coalesce(p_filters, '{}'::jsonb) as f,
           array(select private.agency_ids_with_role(array['owner', 'admin', 'staff'])) as agencies
  ),
  hit as (
    select s.id, s.heading, s.text, i as item, v.retrieved_at, ts_rank_cd(s.search, a.q) as rank, a.q
    from args a
    join public.grant_knowledge_sections s on s.search @@ a.q
    join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id = s.version_id
    join public.grant_knowledge_versions v on v.id = s.version_id
    where btrim(coalesce(p_query, '')) <> ''
      and exists (select 1 from unnest(a.agencies) g (id) where private.grant_knowledge_retrievable(i, g.id))
      and (i.superseded_by is null or coalesce((a.f ->> 'include_superseded')::boolean, false))
      and (a.f ->> 'funder_id' is null or i.funder_id = any (public.grant_funder_chain((a.f ->> 'funder_id')::bigint)))
      and (a.f ->> 'opportunity_id' is null or i.opportunity_id = (a.f ->> 'opportunity_id')::bigint)
      and (a.f ->> 'assistance_listing' is null or (a.f ->> 'assistance_listing') = any (i.assistance_listings))
      and (a.f ->> 'scope' is null or i.scope = a.f ->> 'scope')
      and (jsonb_typeof(a.f -> 'doc_type') is distinct from 'array' or i.doc_type in (select jsonb_array_elements_text(a.f -> 'doc_type')))
      and (jsonb_typeof(a.f -> 'section_kind') is distinct from 'array' or s.section_kind in (select jsonb_array_elements_text(a.f -> 'section_kind')))
      and (jsonb_typeof(a.f -> 'licence_status') is distinct from 'array' or i.licence_status in (select jsonb_array_elements_text(a.f -> 'licence_status')))
    order by rank desc, s.id
    limit greatest(1, least(coalesce(p_limit, 20), 100))
  )
  select h.id, h.heading,
         -- ts_headline only for the rows kept; the markers are taken out of the text first, so only the matched words carry them
         case when h.text is not null and private.grant_knowledge_allows(h.item, 'quote') and least(coalesce((h.item).max_quote_words, 35), 35) >= 2
              then ts_headline('english', translate(h.text, chr(2) || chr(3), ''), h.q,
                     format('MaxWords=%s, MinWords=%s, StartSel="%s", StopSel="%s"', least(coalesce((h.item).max_quote_words, 35), 35),
                            least(15, least(coalesce((h.item).max_quote_words, 35), 35) - 1), chr(2), chr(3))) end,
         (h.item).id, (h.item).title, (h.item).version_label, (h.item).licence_status, (h.item).source_url, h.retrieved_at,
         case when (h.item).superseded_by is not null then coalesce(n.title, 'a newer version') end, (h.item).data_origin
  from hit h
  left join public.grant_knowledge_items n on n.id = (h.item).superseded_by
  order by h.rank desc, h.id;
end;
revoke execute on function public.grant_knowledge_search(text, jsonb, int) from public, anon, service_role;
grant execute on function public.grant_knowledge_search(text, jsonb, int) to authenticated;
