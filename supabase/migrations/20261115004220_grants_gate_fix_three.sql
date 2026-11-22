-- Grant intelligence Phase 3 Task 42c, part 3 (gate-3c-review.md M-1, M-2; N-1 of task-42a-rereview.md): the eval gaps a pattern leaves, and
-- a date inside another date's words. Each function re-created here carries its full newest body with only the change named, its security
-- settings, revokes and grants.
--  * private.grant_without_dates (from 20261115004205): the dates are taken out longest first, as withoutDates does (N-1).
--  * private.grant_pattern_value (new): patternValue (src/lib/grants/awards/patterns.ts) in SQL, the value of one pattern of a kind and
--    filters over what grant_award_pattern_numbers returns; one shared case table pins the twins (tests/fixtures/grants/twin-cases.json).
--  * private.grant_claim_valid (from 20261115004205): a code pattern cites exactly the award records linked to the grant, and its computed
--    value is the one SQL computes over them (eval gaps 1 and 4; ruling G3C-d). checkBrief holds the same rule.
-- Gaps 6 and 7 (M-3, M-4) change no SQL: gap 6 cannot be checked from the stored rows (task-42c-report.md), and gap 7's check is checkBrief's,
-- beside fact_already_usable, which grant_claim_valid has never held.

-- ---------------------------------------------------------------- dates (N-1)

-- As 20261115004205; new (Task 42c, N-1 of the Task 42a re-review): the longest date first, so a date written inside another's words ("1/2/2027"
-- in "11/2/2027") never splits it, whatever order the matches come in. withoutDates in SQL: the text with each whitespace run one space and
-- each date it writes taken out (one space each), so its other numbers are read alone.
create or replace function private.grant_without_dates(t text) returns text
language plpgsql immutable strict parallel safe set search_path = ''
as $f$
declare
  v text := regexp_replace(t, '\s+', ' ', 'g');
  w text;
begin
  for w in select m.whole from (select distinct d.whole from private.grant_date_matches(t) d) m order by char_length(m.whole) desc, m.whole loop
    v := replace(v, w, ' ');
  end loop;
  return v;
end;
$f$;
revoke execute on function private.grant_without_dates(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the value of a pattern (M-2)

-- patternValue in SQL: the value of the pattern of p_kind and p_filters over a (grant_award_pattern_numbers' answer), or null when the kind
-- is not one of the five, the filters are not the one field the kind counts by (recipient_class or state; none for the other three), or
-- name nothing the records hold (the records with none of the field are no value of it).
create function private.grant_pattern_value(a jsonb, p_kind text, p_filters jsonb) returns jsonb
language sql immutable parallel safe set search_path = ''
as $f$
  select case
    when p_kind is null or p_kind not in ('recipient_class_share', 'amount_range', 'state_share', 'awards_per_fiscal_year', 'repeat_recipients')
         or jsonb_typeof(p_filters) is distinct from 'object' or jsonb_typeof(x.k) is distinct from 'object' then null
    when s.field is not null then
      case when (select count(*) from jsonb_object_keys(p_filters)) = 1 and jsonb_typeof(p_filters -> s.field) = 'string'
                and p_filters ->> s.field <> s.none and (x.k -> 'numbers') ? (p_filters ->> s.field)
           then x.base || jsonb_build_object('n', x.k -> 'numbers' -> (p_filters ->> s.field),
                                             'numbers', jsonb_build_object(s.none, coalesce(x.k -> 'numbers' -> s.none, '0'::jsonb), s.counted, x.k -> 'n'))
      end
    when p_filters = '{}'::jsonb then x.base || jsonb_build_object('n', x.k -> 'n', 'numbers', x.k -> 'numbers')
  end
  from (select a -> 'kinds' -> p_kind as k,
               jsonb_build_object('pattern_kind', p_kind, 'query', jsonb_build_object('listings', a -> 'listings', 'fiscal_years', a -> 'fiscal_years',
                                  'filters', p_filters), 'm', a -> 'm', 'capped', a -> 'capped') as base) x
  cross join lateral (select case p_kind when 'recipient_class_share' then 'recipient_class' when 'state_share' then 'state' end as field,
                             case p_kind when 'recipient_class_share' then 'no_class' when 'state_share' then 'no_state' end as none,
                             case p_kind when 'recipient_class_share' then 'with_class' when 'state_share' then 'with_state' end as counted) s;
$f$;
revoke execute on function private.grant_pattern_value(jsonb, text, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the label rules (M-1, M-2)

-- As 20261115004205; new (Task 42c, Gate 3C M-1 and M-2, eval gaps 1 and 4; ruling G3C-d): a code pattern over award records cites exactly the
-- grant's linked set (the records grant_award_pattern_numbers counts), each once, and its computed value is grant_pattern_value's for its kind
-- and filters over them, or it is refused (pattern_sources). A pattern copied from the research is held to the research's statement as before.
-- From 20261115004205:
-- As 20261115004200; new (Task 42a fix round 1, task-42a-review.md M-3 and M-4): an award record's words carry its award date, as checkBrief's
-- award text does; and the numbers a claim writes are read with its own whole dates taken out (private.grant_without_dates), so a date it
-- writes in words ("May 1, 2024") is read only whole, against a source's ISO date ("2024-05-01"), never its "1" against "01". Still parked for
-- the final review (ruling at the Task 37 re-review, progress.md): a staff claim's month written with no day ("opens in April") is checked
-- here in no label, while checkBrief checks a model claim's months in all four labels (verified fact, official requirement, analysis,
-- missing evidence) since Task 42a. From 20261115004200 (Task 42a, Gate 3C I-5): each whole date a claim writes (private.grant_dates_of) is
-- a date of one cited source, in staff_numbers for every label, and on the section-quote path (claim_numbers, any origin) a date of its one
-- quote. From 20261115003700 (Task 37, carry 5; fix round 1, T37-a): staff_numbers, checked last, once the claim fits its label, with the sources
-- of each label as checkBrief reads them (the months and proper names checkBrief also holds a model's claim to stay its own). Each cited
-- source's words: a fact's claim and quote, a finding's rule and explanation, a rule's text, a statement's words and quote, a claim's words, a
-- section reference's quote, and an award record's recipient, state, fiscal year and amount in whole dollars. Otherwise as 2910: null when the claim
-- fits its label, otherwise the reason (a code). p_claim is a claim row as jsonb (brief_id, claim_type, origin, computed, needed_*; id when
-- stored); p_refs its references as rows (kind and the one target column, quote). Read as p_agency_id sees the research: a statement or a
-- section counts only from research of the brief's grant that the agency approved (private.grant_profile_approved), a statement only as the
-- agency sees it (not removed, not on a removed one's chain, not another agency's own), and a rule only when approved for the grant as it is
-- now. A statement carried forward on the same-hash path may still cite an older version's section: it stands as the agency's approved
-- research states it. A section cited directly must be of a version that research read (carry 2). A quote a section reference stores must be
-- one its document's licence allows, as grant_profile_save requires, held to its section: cleaned by private.grant_quote_clean, at least 30
-- characters and 4 words (section_quote_short), found in the section's stored text by private.grant_ai_quote_in (section_quote_not_found), and
-- an official requirement that rests on section quotes alone writes every number of its words in one of them (claim_numbers). No API role
-- calls it.
create or replace function private.grant_claim_valid(p_claim jsonb, p_refs jsonb, p_agency_id bigint) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_hash text;
  v_refs jsonb := coalesce(p_refs, '[]');
  v_type text := p_claim ->> 'claim_type';
  v_awards bigint[];
  v_numbers jsonb;
  v_bad text;
  v_numbers_ok boolean;
begin
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = (p_claim ->> 'brief_id')::bigint;
  if not found then
    return 'brief_not_found';
  end if;
  if jsonb_typeof(v_refs) <> 'array' or exists (select 1 from jsonb_array_elements(v_refs) r where jsonb_typeof(r) <> 'object') then
    return 'refs_not_a_list';
  end if;
  v_hash := (select o.content_hash from public.grant_opportunities o where o.id = v_brief.opportunity_id);

  -- each reference: its target exists for this brief and is one the agency may cite
  select x.reason into v_bad
  from jsonb_array_elements(v_refs) with ordinality r (e, n)
  cross join lateral (select case r.e ->> 'kind'
    when 'fact' then case when not exists (
      select 1 from public.grant_facts f where f.id = (r.e ->> 'fact_id')::bigint and f.workspace_id = v_brief.workspace_id) then 'fact_not_found' end
    when 'finding' then case when not exists (
      select 1 from public.grant_eligibility_findings g where g.id = (r.e ->> 'finding_id')::bigint and g.workspace_id = v_brief.workspace_id) then 'finding_not_found' end
    when 'award' then case when not exists (select 1 from public.grant_awards a where a.id = (r.e ->> 'award_id')::bigint) then 'award_not_found' end
    when 'requirement' then case when not exists (
      select 1 from public.grant_requirements q
      where q.id = (r.e ->> 'requirement_id')::bigint and q.opportunity_id = v_brief.opportunity_id
        and (q.owner_agency_id is null or q.owner_agency_id = p_agency_id) and q.review_state = 'approved'
        and (q.origin = 'source_field' or q.approved_hash = v_hash)) then 'requirement_not_approved' end
    when 'profile_item' then case when not exists (
      select 1 from public.grant_funder_profiles p cross join lateral public.grant_profile_visible_items(p.id, p_agency_id) i
      where p.opportunity_id = v_brief.opportunity_id and private.grant_profile_approved(p.id, p_agency_id)
        and i.id = (r.e ->> 'profile_item_id')::bigint) then 'profile_item_not_approved' end
    when 'section' then case
      when not exists (
        select 1 from public.grant_knowledge_sections s join public.grant_funder_profiles p on s.version_id = any (p.source_version_ids)
        where s.id = (r.e ->> 'section_id')::bigint and p.opportunity_id = v_brief.opportunity_id
          and private.grant_profile_approved(p.id, p_agency_id)) then 'section_not_in_research'
      when r.e ->> 'quote' is null then null
      when coalesce(char_length(private.grant_quote_clean(r.e ->> 'quote')) < 30
                    or cardinality(string_to_array(private.grant_quote_clean(r.e ->> 'quote'), ' ')) < 4, true) then 'section_quote_short'
      when not exists (
        select 1 from public.grant_knowledge_sections s
        where s.id = (r.e ->> 'section_id')::bigint and s.text is not null and private.grant_ai_quote_in(s.text, r.e ->> 'quote')) then 'section_quote_not_found'
      when not exists (
        select 1 from public.grant_knowledge_sections s join public.grant_knowledge_items k on k.id = s.item_id
        where s.id = (r.e ->> 'section_id')::bigint and private.grant_knowledge_allows(k, 'quote')
          and coalesce(cardinality(string_to_array(private.grant_quote_clean(r.e ->> 'quote'), ' '))
                       <= case when k.licence_status = 'link_only' then coalesce(k.max_quote_words, 0) else k.max_quote_words end, true))
        then 'section_quote_licence'
      end
    when 'claim' then case when not exists (
      select 1 from public.grant_brief_claims c
      where c.id = (r.e ->> 'ref_claim_id')::bigint and c.brief_id = v_brief.id and c.removed_at is null
        and c.id is distinct from (p_claim ->> 'id')::bigint) then 'claim_not_found' end
    else 'ref_kind' end as reason) x
  where x.reason is not null
  order by r.n
  limit 1;
  if v_bad is not null then
    return v_bad;
  end if;

  if v_type = 'verified_fact' then
    -- every fact it cites is confirmed, on or before its last day, not replaced by an edit, and its evidence not gone
    if exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
               where r ->> 'kind' = 'fact'
                 and not (f.state = 'confirmed' and (f.valid_until is null or f.valid_until >= current_date) and not private.grant_fact_evidence_gone(f)
                          and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id))) then
      return 'fact_not_usable';
    end if;
    if not exists (select 1 from jsonb_array_elements(v_refs) r where r ->> 'kind' in ('fact', 'finding', 'award')) then
      return 'no_fact_finding_or_award';
    end if;
  elsif v_type = 'official_requirement' then
    -- an approved rule or an official statement of the research, or else a section quote that writes the claim's numbers
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
                   where r ->> 'kind' = 'requirement' or i.claim_type = 'official_requirement') then
      if not exists (select 1 from jsonb_array_elements(v_refs) r where r ->> 'kind' = 'section' and r ->> 'quote' is not null) then
        return 'no_official_source';
      end if;
      if not exists (select 1 from jsonb_array_elements(v_refs) r
                     where r ->> 'kind' = 'section' and r ->> 'quote' is not null
                       -- fix round 1 (M-4): the claim's numbers outside its own whole dates
                       and private.grant_claim_numbers_in(private.grant_without_dates(coalesce(p_claim ->> 'text', '')), r ->> 'quote')
                       -- Task 42a (I-5): and that quote writes each whole date of the claim
                       and not exists (select d.v from private.grant_dates_of(coalesce(p_claim ->> 'text', '')) d (v)
                                       except select q.v from private.grant_dates_of(private.grant_quote_clean(r ->> 'quote')) q (v))) then
        return 'claim_numbers';
      end if;
    end if;
  elsif v_type = 'historical_pattern' then
    if p_claim ->> 'origin' is distinct from 'code' then
      return 'pattern_not_by_code';
    end if;
    if jsonb_typeof(p_claim -> 'computed') is distinct from 'object' then
      return 'pattern_not_computed';
    end if;
    -- at least PATTERN_MIN_AWARDS (3) distinct award records, or the research's own pattern with its numbers. Task 42c (Gate 3C M-1 and M-2,
    -- eval gaps 1 and 4; ruling G3C-d): the records are exactly the grant's linked set (never a selection, as grant_profile_save holds the
    -- research's patterns), and computed is the value grant_pattern_value gives over grant_award_pattern_numbers for its kind and filters
    v_awards := array(select (r ->> 'award_id')::bigint from jsonb_array_elements(v_refs) r where r ->> 'kind' = 'award');
    v_numbers := public.grant_award_pattern_numbers(v_brief.opportunity_id);
    if not coalesce(cardinality(v_awards) >= 3 and private.grant_ids_distinct(v_awards)
                    and array(select x from unnest(v_awards) x order by x)
                        = array(select x::bigint from jsonb_array_elements_text(v_numbers -> 'award_ids') x order by 1)
                    and p_claim -> 'computed' = private.grant_pattern_value(v_numbers, p_claim -> 'computed' ->> 'pattern_kind',
                                                                             p_claim -> 'computed' -> 'query' -> 'filters'), false)
       and not exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_profile_items i on i.id = (r ->> 'profile_item_id')::bigint
                       where r ->> 'kind' = 'profile_item' and i.claim_type = 'historical_pattern'
                         and coalesce(p_claim -> 'computed' -> 'm' = i.value -> 'm' and p_claim -> 'computed' -> 'n' = i.value -> 'n', false)
                         and (p_claim -> 'computed' -> 'numbers') is not distinct from (i.value -> 'numbers')) then
      return 'pattern_sources';
    end if;
  elsif v_type = 'reasonable_analysis' then
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   left join public.grant_brief_claims c on r ->> 'kind' = 'claim' and c.id = (r ->> 'ref_claim_id')::bigint
                   left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
                   where coalesce(c.claim_type, i.claim_type) <> 'reasonable_analysis') then
      return 'analysis_basis';
    end if;
  elsif v_type = 'missing_evidence' then
    if num_nonnulls(p_claim ->> 'needed_fact_key', p_claim ->> 'needed_doc_kind', p_claim ->> 'needed_other') <> 1 then
      return 'missing_names_one';
    end if;
    -- what creates the need; a fact (the disposed-document claim) or a finding (an unknown one) only for code's
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   where r ->> 'kind' in ('requirement', 'profile_item', 'section')
                      or (p_claim ->> 'origin' = 'code' and r ->> 'kind' in ('fact', 'finding'))) then
      return 'missing_cause';
    end if;
  else
    return 'unknown_label';
  end if;
  -- Task 37 (carry 5; fix round 1, T37-a): a staff claim's numbers, from the cited sources its label reads (checkBrief's rule)
  if p_claim ->> 'origin' = 'staff' then
    with src as (
      select r ->> 'kind' as kind, coalesce(c.claim_type, i.claim_type) as claim_type,
             private.grant_quote_clean(concat_ws(' ', f.claim, f.quote, g.requirement_text, g.explanation, q.requirement_text, i.text, i.quote, c.text,
               case when r ->> 'kind' = 'section' then r ->> 'quote' end, a.recipient_name, a.recipient_state, a.fiscal_year::text,
               trim_scale(a.amount_obligated_cents / 100.0)::text, a.award_date::text)) as words -- fix round 1 (M-3): and the award date
      from jsonb_array_elements(v_refs) r
      left join public.grant_facts f on r ->> 'kind' = 'fact' and f.id = (r ->> 'fact_id')::bigint
      left join public.grant_eligibility_findings g on r ->> 'kind' = 'finding' and g.id = (r ->> 'finding_id')::bigint
      left join public.grant_requirements q on r ->> 'kind' = 'requirement' and q.id = (r ->> 'requirement_id')::bigint
      left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
      left join public.grant_brief_claims c on r ->> 'kind' = 'claim' and c.id = (r ->> 'ref_claim_id')::bigint
      left join public.grant_awards a on r ->> 'kind' = 'award' and a.id = (r ->> 'award_id')::bigint
    ), said as (
      -- fix round 1 (M-4): the claim's numbers outside its own whole dates, which dated reads whole
      select n.v from private.grant_numbers_of(private.grant_without_dates(coalesce(p_claim ->> 'text', ''))) n (v)
    ), dated as (
      -- Task 42a (Gate 3C I-5; spec §6.1 S8): each whole date the claim writes is a date of ONE cited source, never pieced from several
      select d.v from private.grant_dates_of(coalesce(p_claim ->> 'text', '')) d (v)
    )
    select case
      -- a verified fact: from its facts, findings and award records, never from a rule
      when v_type = 'verified_fact' then not exists (
        select s.v from said s except
        select x.v from src cross join lateral private.grant_numbers_of(src.words) x (v) where src.kind in ('fact', 'finding', 'award'))
        and not exists (select 1 from dated d where not exists (
          select 1 from src cross join lateral private.grant_dates_of(src.words) y (v) where src.kind in ('fact', 'finding', 'award') and y.v = d.v))
      -- an official requirement: one rule, official statement or section quote writes every number and every whole date
      -- fix round 1 (M-4): a claim with no number left but a whole date is not exempt (its date is checked below)
      when v_type = 'official_requirement' then (not exists (select 1 from said) and not exists (select 1 from dated)) or exists (
        select 1 from src
        where (src.kind in ('requirement', 'section') or (src.kind = 'profile_item' and src.claim_type = 'official_requirement'))
          and not exists (select s.v from said s except select x.v from private.grant_numbers_of(src.words) x (v))
          and not exists (select d.v from dated d except select y.v from private.grant_dates_of(src.words) y (v)))
      -- an analysis built on a pattern writes no number; any other analysis and a missing item, from every cited source, each date from one
      when v_type = 'reasonable_analysis' and exists (select 1 from src where src.claim_type = 'historical_pattern')
        then not exists (select 1 from said) and not exists (select 1 from dated) -- fix round 1 (M-4): nor a date
      else not exists (select s.v from said s except select x.v from src cross join lateral private.grant_numbers_of(src.words) x (v))
        and not exists (select 1 from dated d where not exists (
          select 1 from src cross join lateral private.grant_dates_of(src.words) y (v) where y.v = d.v))
    end into v_numbers_ok;
    if not v_numbers_ok then
      return 'staff_numbers';
    end if;
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_claim_valid(jsonb, jsonb, bigint) from public, anon, authenticated, service_role;
