-- Grant intelligence Phase 3 Task 8, fix round 1 (task-8-review.md; ruling T8-a: spec §7.2 and §7.3 win over the brief). 20261124100037 is
-- unchanged; the function re-created here carries its full body, security settings and grants. Its result gains a column, so it is dropped
-- and made again (nothing depends on it).
--  * T8-a: a link-only item is never searched. It is never fetched either, and the Documents list shows its title, link and our note.
--  * I-2: attribution_text is returned, so an open licence's quote is shown with the attribution spec §7.2 requires.
--  * M-7: p_filters.agency_id keeps the search to one agency (the client's): only that agency's own items and the shared ones, and only for a
--    caller who is a member of it. Without it, as before, every agency of the caller.
--  * M-10: the query is cut at 200 characters, as searchKnowledge cuts it.
-- As before: security invoker with an SQL-standard body (begin atomic), so names are bound when it is made and the caller needs no usage on
-- private; only items retrievable for one of the caller's agencies; a superseded item only with include_superseded; the headline only where
-- the licence allows `quote` and the text is stored, at most the item's max_quote_words (35 without a limit), its matches between chr(2)
-- and chr(3).

drop function public.grant_knowledge_search(text, jsonb, int);

create function public.grant_knowledge_search(p_query text, p_filters jsonb default '{}'::jsonb, p_limit int default 20)
returns table (section_id bigint, heading text, headline text, item_id bigint, title text, version_label text, licence_status text,
               source_url text, retrieved_at timestamptz, superseded_by_title text, data_origin text, attribution_text text)
language sql stable security invoker set search_path = ''
begin atomic
  with args as (
    select websearch_to_tsquery('english', left(coalesce(p_query, ''), 200)) as q, coalesce(p_filters, '{}'::jsonb) as f,
           array(select g from private.agency_ids_with_role(array['owner', 'admin', 'staff']) g
                 where coalesce(p_filters ->> 'agency_id', '') = '' or g = (p_filters ->> 'agency_id')::bigint) as agencies
  ),
  hit as (
    select s.id, s.heading, s.text, i as item, v.retrieved_at, ts_rank_cd(s.search, a.q) as rank, a.q
    from args a
    join public.grant_knowledge_sections s on s.search @@ a.q
    join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id = s.version_id
    join public.grant_knowledge_versions v on v.id = s.version_id
    where btrim(left(coalesce(p_query, ''), 200)) <> ''
      and i.licence_status <> 'link_only'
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
         case when (h.item).superseded_by is not null then coalesce(n.title, 'a newer version') end, (h.item).data_origin, (h.item).attribution_text
  from hit h
  left join public.grant_knowledge_items n on n.id = (h.item).superseded_by
  order by h.rank desc, h.id;
end;
revoke execute on function public.grant_knowledge_search(text, jsonb, int) from public, anon, service_role;
grant execute on function public.grant_knowledge_search(text, jsonb, int) to authenticated;
