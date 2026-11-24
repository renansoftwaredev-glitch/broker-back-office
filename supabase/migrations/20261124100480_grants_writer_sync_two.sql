-- Grant writer Phase 4, sync S2 fix (Phase 3 Task 39, 20261124100132_grants_consents.sql): grant_documents.kind and GRANT_DOC_KINDS gained
-- reviewer_feedback ("Reviewer comments" in DOC_KIND_LABELS). The writer's two SQL twins of those lists follow, re-created from their newest
-- definitions with only that kind added:
--  * private.grant_writer_doc_kinds() (20261124100340): the twin of GRANT_DOC_KINDS that gapOk (src/lib/grants/writer/plan/notes.ts) reads,
--    so a need that names Reviewer comments is taken by the database as the page and the model schema take it
--    (grants_p4_versions.test.sql holds it equal to the kind check less platform_export);
--  * private.grant_writer_refs_of(jsonb) (20261124100310): a document ref's label, as refsOf names it from DOC_KIND_LABELS
--    (tests/integration/grants/writer-seed.test.ts walks every kind of GRANT_DOC_KINDS).

-- As 20261124100340; new (sync S2): reviewer_feedback, in GRANT_DOC_KINDS's order
create or replace function private.grant_writer_doc_kinds() returns text[]
language sql immutable set search_path = ''
as $$
  select array['business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application', 'reviewer_feedback', 'award_notice',
               'impact_report', 'support_letter', 'other']
$$;
revoke execute on function private.grant_writer_doc_kinds() from public, anon, authenticated, service_role;

-- As 20261124100310; new (sync S2): reviewer_feedback's label "Reviewer comments"
-- Every citable row of a stored input (p_packet: the whole WriterInputV1, as grant_writer_inputs.packet holds it), exactly as refsOf in
-- src/lib/grants/writer/contract/refs.ts lists them: the same walk order, keys, kinds, claim types, labels (300 characters), texts, hashes
-- and usable_for, and a key met again keeps its first ref. tests/integration/grants/writer-seed.test.ts proves the two equal on every
-- fixture. Walk: facts, findings, requirements, items, claims (in the brief's section order), awards, examples, guidance sections, the
-- sections only a citation names, documents. A ref's text is its parts one per line, nulls left out (refsOf's lines()).
create or replace function private.grant_writer_refs_of(p_packet jsonb)
returns table (ref_key text, kind text, claim_type text, label text, text text, text_hash text, usable_for text)
language sql immutable set search_path = ''
as $$
  with p as (select p_packet -> 'packet' as j),
  -- every profile item, in refsOf's itemsOf order
  items as (
    select i.v, row_number() over (order by l.n, i.n) as n
    from p,
      lateral (values (1, p.j #> '{requirements,submission}'), (2, p.j #> '{requirements,instructions}'), (3, p.j #> '{requirements,budgetRules}'),
                      (4, case when p.j #> '{rubric,published}' = 'true'::jsonb then p.j #> '{rubric,criteria}' else jsonb_build_array(p.j #> '{rubric,note}') end),
                      (5, p.j #> '{funder,mission}'), (6, p.j #> '{funder,priorities}'), (7, p.j #> '{funder,purpose}'), (8, p.j #> '{funder,restrictions}'),
                      (9, p.j #> '{funder,reviewerGuidance}'), (10, p.j #> '{funder,outcomes}'), (11, p.j #> '{funder,analysis}'),
                      (12, p.j #> '{awards,patterns}')) l (n, list),
      lateral jsonb_array_elements(case when jsonb_typeof(l.list) = 'array' then l.list else '[]' end) with ordinality i (v, n)
  ),
  -- every brief claim with its section, in the brief's section order (BRIEF_SECTION_KEYS)
  claims as (
    select c.v, s.key as section, row_number() over (order by s.n, c.n) as n
    from p,
      unnest(array['eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives',
                   'positioning', 'budget', 'risks', 'recommendation']) with ordinality s (key, n),
      lateral jsonb_array_elements(coalesce(p.j #> array['strategy', 'sections', s.key], '[]')) with ordinality c (v, n)
  ),
  -- the citations whose section may be met only here: the AI rule's, the rules', the items' and the claims'
  cites as (
    select t.c, row_number() over (order by t.g, t.n1, t.n2) as n
    from (select 1 as g, 0::bigint as n1, 0::bigint as n2, p.j #> '{aiUse,citation}' as c from p
          union all
          select 2, r.n, 0, r.v -> 'citation' from p, jsonb_array_elements(coalesce(p.j #> '{requirements,rules}', '[]')) with ordinality r (v, n)
          union all
          select 3, i.n, 0, i.v -> 'citation' from items i
          union all
          select 4, c.n, x.n, x.v from claims c, jsonb_array_elements(coalesce(c.v -> 'citations', '[]')) with ordinality x (v, n)) t
    where jsonb_typeof(t.c) = 'object'
  ),
  walk as (
    select 1 as g, f.n, 'fact' as kind, f.v ->> 'id' as id, f.v ->> 'claim_type' as claim_type, f.v ->> 'claim' as label,
           concat_ws(E'\n', f.v ->> 'claim', f.v ->> 'quote') as text, 'fact' as usable_for
    from p, jsonb_array_elements(coalesce(p.j #> '{client,facts}', '[]')) with ordinality f (v, n)
    union all
    select 2, f.n, 'finding', f.v ->> 'id', f.v ->> 'claim_type', f.v ->> 'text', f.v ->> 'text', 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{eligibility,findings}', '[]')) with ordinality f (v, n)
    union all
    select 3, r.n, 'requirement', r.v ->> 'id', r.v ->> 'claim_type', r.v ->> 'text', concat_ws(E'\n', r.v ->> 'text', r.v #>> '{citation,quote}'), 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{requirements,rules}', '[]')) with ordinality r (v, n)
    union all
    select 4, i.n, 'item', i.v ->> 'id', i.v ->> 'claim_type', i.v ->> 'text', concat_ws(E'\n', i.v ->> 'text', i.v #>> '{citation,quote}'),
           case when i.v ->> 'claim_type' = 'official_requirement' then 'fact' else 'basis_only' end
    from items i
    union all
    -- spec §8, ruling T2-d (refs.ts claimUse): patterns and gaps support nothing; an objectives claim supports a plan sentence; any other
    -- goes by its label
    select 5, c.n, 'claim', c.v ->> 'id', c.v ->> 'claim_type', c.v ->> 'text',
           (select string_agg(x.t, E'\n' order by x.o)
            from (select c.v ->> 'text' as t, 0::bigint as o
                  union all
                  select q.v ->> 'quote', q.n from jsonb_array_elements(coalesce(c.v -> 'citations', '[]')) with ordinality q (v, n)) x),
           case when c.v ->> 'claim_type' in ('historical_pattern', 'missing_evidence') then 'basis_only'
                when c.section = 'objectives' then 'plan'
                when c.v ->> 'claim_type' in ('verified_fact', 'official_requirement') then 'fact'
                else 'basis_only' end
    from claims c
    union all
    select 6, a.n, 'award', a.v ->> 'id', a.v ->> 'claim_type', coalesce(a.v ->> 'title', 'Award record'),
           concat_ws(E'\n', a.v ->> 'title', a.v ->> 'recipientName', a.v ->> 'amountObligatedCents', a.v ->> 'awardDate'), 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{awards,comparables}', '[]')) with ordinality a (v, n)
    union all
    -- examples are read for structure and wording, never cited (spec §10.5); a link_only one has no text (G5)
    select 7, e.n, 'section', e.v ->> 'sectionId', 'document',
           case when e.v ->> 'heading' is null then e.v ->> 'title' else (e.v ->> 'title') || ': ' || (e.v ->> 'heading') end,
           coalesce(e.v ->> 'text', ''), 'document'
    from p, jsonb_array_elements(coalesce(p.j #> '{guidance,examples}', '[]')) with ordinality e (v, n)
    union all
    select 8, s.n, 'section', s.v ->> 'id', 'official_requirement',
           case when s.v ->> 'heading' is null then s.v ->> 'title' else (s.v ->> 'title') || ': ' || (s.v ->> 'heading') end,
           concat_ws(E'\n', s.v ->> 'heading', s.v ->> 'text'), 'fact'
    from p, jsonb_array_elements(coalesce(p.j #> '{guidance,sections}', '[]')) with ordinality s (v, n)
    union all
    select 9, c.n, 'section', c.c ->> 'sectionId', 'official_requirement', c.c ->> 'title', '', 'fact'
    from cites c
    union all
    -- DOC_KIND_LABELS of src/lib/grants/documents.ts
    select 10, d.n, 'document', d.v ->> 'id', 'document',
           concat_ws(', ', case d.v ->> 'kind' when 'business_plan' then 'Business plan' when 'financial_statement' then 'Financial statement'
                                               when 'project_budget' then 'Project budget' when 'registration' then 'Registration'
                                               when 'past_application' then 'Past application' when 'award_notice' then 'Award notice'
                                               when 'impact_report' then 'Impact report' when 'support_letter' then 'Support letter'
                                               when 'reviewer_feedback' then 'Reviewer comments'
                                               when 'other' then 'Other' end,
                     d.v ->> 'docDate'),
           '', 'document'
    from (select x.v, row_number() over (order by x.l, x.n) as n
          from p, lateral (select 1 as l, y.v, y.n from jsonb_array_elements(coalesce(p.j #> '{client,documents}', '[]')) with ordinality y (v, n)
                           union all
                           select 2, y.v, y.n from jsonb_array_elements(coalesce(p.j #> '{client,ownPastApplications}', '[]')) with ordinality y (v, n)) x) d
  ),
  firsts as (
    select distinct on (w.kind, w.id) w.* from walk w order by w.kind, w.id, w.g, w.n
  )
  select f.kind || ':' || f.id, f.kind, f.claim_type, left(f.label, 300), f.text,
         encode(sha256(convert_to(normalize(f.text, NFC), 'UTF8')), 'hex'), f.usable_for
  from firsts f
  order by f.g, f.n
$$;
revoke execute on function private.grant_writer_refs_of(jsonb) from public, anon, authenticated, service_role;
