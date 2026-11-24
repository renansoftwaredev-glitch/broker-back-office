-- Grant intelligence Phase 3 Task 42a fix round 1 (task-42a-review.md M-2, M-3, M-4, M-6). 20261124100134 is unchanged; each function
-- re-created here carries its full body from 4200 with only the change named, its security settings, revokes and grants. The twins are pinned
-- by one shared case table, tests/fixtures/grants/twin-cases.json (grants_p3_twin_cases.test.sql and tests/unit/grants/twin-cases.test.ts).
--  * private.grant_date_matches (new): each date a text writes, with its words: dateMatches (src/lib/grants/extract/quote-check.ts) in SQL.
--  * private.grant_dates_of (from 4200): the same dates, read through grant_date_matches (M-6).
--  * private.grant_without_dates (new): withoutDates in SQL, the text with each date it writes taken out (M-4).
--  * private.grant_names_customer (new): namesCustomer (src/lib/grants/research/quote-rule.ts) in SQL, GR053's rule (M-2).
--  * private.grant_claim_valid (from 4200): an award record's words carry its award date (M-3), and a claim's numbers are read with its own
--    whole dates taken out, so "May 1, 2024" is read whole against "2024-05-01" (M-4).
--  * public.grant_profile_item_add (from 4200): GR053 through private.grant_names_customer (M-2).

-- ---------------------------------------------------------------- dates (M-4, M-6)

-- dateMatches in SQL: each date a text writes with the words that write it (whole), as YYYY-MM-DD (day), in ISO (2027-03-16), US numeric month
-- first (3/16/2027) and month-name forms (March 16, 2027; 16 March 2027), each whitespace run read as one space; a month outside 1 to 12 or a
-- day the month lacks (Feb. 30) is none. As Date.UTC does, a year under 100 is read as 19xx for the leap-year test.
create function private.grant_date_matches(t text) returns table (whole text, day text)
language sql immutable strict parallel safe set search_path = ''
as $f$
  select d.whole, lpad(d.yr::text, 4, '0') || '-' || lpad(d.mo::text, 2, '0') || '-' || lpad(d.dy::text, 2, '0')
  from (select regexp_replace(t, '\s+', ' ', 'g') as s,
               'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?' as mon,
               array['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as names) x
  cross join lateral (
    select r[1], r[2]::int, r[3]::int, r[4]::int from regexp_matches(x.s, '((?<![0-9])([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?![0-9]))', 'g') r
    union all
    select r[1], r[4]::int, r[2]::int, r[3]::int from regexp_matches(x.s, '((?<![0-9])([0-9]{1,2})[/.-]([0-9]{1,2})[/.-]([0-9]{4})(?![0-9]))', 'g') r
    union all
    select r[1], r[4]::int, array_position(x.names, lower(left(r[2], 3))), r[3]::int
    from regexp_matches(x.s, '(\y(' || x.mon || ')\.? ([0-9]{1,2})(?:st|nd|rd|th)?,? ([0-9]{4})(?![0-9]))', 'gi') r
    union all
    select r[1], r[4]::int, array_position(x.names, lower(left(r[3], 3))), r[2]::int
    from regexp_matches(x.s, '((?<![0-9])([0-9]{1,2})(?:st|nd|rd|th)? (?:of )?(' || x.mon || ')\.?,? ([0-9]{4})(?![0-9]))', 'gi') r
  ) d (whole, yr, mo, dy)
  cross join lateral (select case when d.yr < 100 then 1900 + d.yr else d.yr end) c (yy)
  where d.mo between 1 and 12 and d.dy >= 1
    and d.dy <= case when d.mo = 2 then case when (c.yy % 4 = 0 and c.yy % 100 <> 0) or c.yy % 400 = 0 then 29 else 28 end
                     when d.mo in (4, 6, 9, 11) then 30 else 31 end;
$f$;
revoke execute on function private.grant_date_matches(text) from public, anon, authenticated, service_role;

-- As 20261124100134; new (fix round 1, M-6): read through private.grant_date_matches. datesIn in SQL: the dates a text writes, as YYYY-MM-DD.
create or replace function private.grant_dates_of(t text) returns setof text
language sql immutable strict parallel safe set search_path = ''
as $f$
  select distinct m.day from private.grant_date_matches(t) m;
$f$;
revoke execute on function private.grant_dates_of(text) from public, anon, authenticated, service_role;

-- withoutDates in SQL (fix round 1, M-4): the text with each whitespace run one space and each date it writes taken out (one space each), so
-- its other numbers are read alone.
create function private.grant_without_dates(t text) returns text
language plpgsql immutable strict parallel safe set search_path = ''
as $f$
declare
  v text := regexp_replace(t, '\s+', ' ', 'g');
  w text;
begin
  for w in select distinct m.whole from private.grant_date_matches(t) m loop
    v := replace(v, w, ' ');
  end loop;
  return v;
end;
$f$;
revoke execute on function private.grant_without_dates(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- customers' names (M-2)

-- namesCustomer in SQL: a statement's words name one of p_names (each read as private.grant_quote_at reads a quote: whole words, case-folded,
-- straightened) that its quote does not, or its quote was not found in the document's stored text (p_quote_found false). GR053's rule.
create function private.grant_names_customer(p_text text, p_quote text, p_quote_found boolean, p_names text[]) returns boolean
language sql immutable parallel safe set search_path = ''
as $f$
  select exists (select 1 from unnest(p_names) n (name)
                 where private.grant_quote_at(p_text, n.name) > 0
                   and not (coalesce(p_quote_found, false) and coalesce(private.grant_quote_at(p_quote, n.name) > 0, false)));
$f$;
revoke execute on function private.grant_names_customer(text, text, boolean, text[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the label rules (M-3, M-4)

-- As 20261124100134; new (Task 42a fix round 1, task-42a-review.md M-3 and M-4): an award record's words carry its award date, as checkBrief's
-- award text does; and the numbers a claim writes are read with its own whole dates taken out (private.grant_without_dates), so a date it
-- writes in words ("May 1, 2024") is read only whole, against a source's ISO date ("2024-05-01"), never its "1" against "01". Still parked for
-- the final review (ruling at the Task 37 re-review, progress.md): a staff claim's month written with no day ("opens in April") is checked
-- here in no label, while checkBrief checks a model claim's months in all four labels (verified fact, official requirement, analysis,
-- missing evidence) since Task 42a. From 20261124100134 (Task 42a, Gate 3C I-5): each whole date a claim writes (private.grant_dates_of) is
-- a date of one cited source, in staff_numbers for every label, and on the section-quote path (claim_numbers, any origin) a date of its one
-- quote. From 20261124100130 (Task 37, carry 5; fix round 1, T37-a): staff_numbers, checked last, once the claim fits its label, with the sources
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
    -- at least PATTERN_MIN_AWARDS (3) distinct award records whose count is computed.m, or the research's own pattern with its numbers
    v_awards := array(select (r ->> 'award_id')::bigint from jsonb_array_elements(v_refs) r where r ->> 'kind' = 'award');
    if not coalesce(cardinality(v_awards) >= 3 and private.grant_ids_distinct(v_awards)
                    and p_claim -> 'computed' -> 'm' = to_jsonb(cardinality(v_awards)), false)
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

-- ---------------------------------------------------------------- no customer's name in shared research (M-2)

-- As 20261124100134; new (Task 42a fix round 1, task-42a-review.md M-2): GR053's rule is private.grant_names_customer, the twin of
-- namesCustomer, with the agency's customers gathered as before. From 20261124100134 (Task 42a, I-6): GR053, once the quote is found and
-- before the insert. Otherwise as 2830:
-- As 20261124100058; new (Task 28b): the quote is cleaned by private.grant_quote_clean, so its length and words are those the matcher reads;
-- a statement whose words state a number or number word its quote does not write is refused (22023); and the quote's position is the one
-- private.grant_quote_at found, word-bounded, never strpos's first plain hit (T22 M-3). A statement the worker missed, quoted from an
-- official document (§8.3 step 2). p: part, text, quote, section_id, value (optional object). The section is of the grant's own document or
-- one of its funder or an ancestor, shared or this agency's, in the item's current version, and not replaced, revoked, excluded, a sample or
-- reported (test data only for test research). The quote is at least 30 characters and 4 words and found by the one quote rule in the stored
-- section text (GR031); where no text is stored it is kept as the staff member wrote it with support 'staff'. Its document's licence must
-- allow quoting it (GR032). The item belongs to the caller's agency. Any staff member. Returns the item's id.
create or replace function public.grant_profile_item_add(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_quote text := private.grant_quote_clean(p ->> 'quote');
  v_section public.grant_knowledge_sections;
  v_item public.grant_knowledge_items;
  v_at int;
  v_start int;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in ('part', 'text', 'quote', 'section_id', 'value'))
     or p ->> 'section_id' is null or char_length(p ->> 'quote') > 2000 or (p ? 'value' and jsonb_typeof(p -> 'value') not in ('object', 'null')) then
    raise exception 'A statement takes its part, its words, and the quote and section it comes from.' using errcode = '22023';
  end if;
  if private.grant_sensitive_kind(p ->> 'text') is not null or private.grant_sensitive_kind(p ->> 'quote') is not null
     or exists (select 1 from private.json_strings(p -> 'value') s (value) where private.grant_sensitive_kind(s.value) is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if coalesce(char_length(v_quote) < 30 or cardinality(string_to_array(v_quote, ' ')) < 4, true) then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;
  if not private.grant_claim_numbers_in(p ->> 'text', p ->> 'quote') then
    raise exception 'Every number and number word in the statement must be written in its quote.' using errcode = '22023';
  end if;

  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for update; -- one change at a time, and none during an approval
  select s.* into v_section
  from public.grant_knowledge_sections s
  join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id = s.version_id
  join public.grant_knowledge_versions v on v.id = s.version_id
  where s.id = (p ->> 'section_id')::bigint
    and i.superseded_by is null and i.revoked_at is null and i.licence_status <> 'excluded' and i.doc_type <> 'sample_application'
    and i.evidence_label <> 'reported' and (i.owner_agency_id is null or i.owner_agency_id = v_agency)
    and (i.opportunity_id = v_prof.opportunity_id
         or (i.opportunity_id is null and i.scope in ('global', 'funder') and i.funder_id = any (public.grant_funder_chain(v_prof.funder_id))))
    and (v_prof.data_origin <> 'live' or (i.data_origin = 'live' and v.data_origin = 'live'));
  if not found then
    raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
  end if;
  select i.* into v_item from public.grant_knowledge_items i where i.id = v_section.item_id;
  -- carry 2: the licence lets us quote it, within its word limit (none recorded: no limit; a link-only document: 0). The case is in
  -- parentheses: an IF condition ends at its first THEN outside them.
  if not private.grant_knowledge_allows(v_item, 'quote')
     or cardinality(string_to_array(v_quote, ' '))
        > (case when v_item.licence_status = 'link_only' then coalesce(v_item.max_quote_words, 0) else v_item.max_quote_words end) then
    raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
  end if;
  if v_section.text is not null then
    -- the matcher's own position: the section text is normalized, so it is the text's own and the cleaned quote lines up with it
    v_at := private.grant_quote_at(v_section.text, p ->> 'quote');
    if v_at = 0 then
      raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
    end if;
  end if;
  -- Task 42a (Gate 3C I-6): a statement is shared research, so it names none of this agency's customers (a grant workspace's company, or its
  -- confirmed legal name) in its own words. A public record may: the name stands when the quote, found in the stored text, names it too.
  if private.grant_names_customer(p ->> 'text', p ->> 'quote', coalesce(v_at, 0) > 0,
       array(select c.name from public.grant_workspaces w join public.clients k on k.id = w.client_id
             join public.companies c on c.id = w.company_id where k.agency_id = v_agency
             union
             select f.value #>> '{}' from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
             join public.clients k on k.id = w.client_id
             where k.agency_id = v_agency and f.field_key = 'legal_name' and f.state = 'confirmed')) then
    raise exception 'Write only what the funder''s document says. This statement names one of your customers.' using errcode = 'GR053';
  end if;
  v_start := case when v_at > 0 then v_section.char_start + v_at - 1 else v_section.char_start end;

  insert into public.grant_profile_items (profile_id, position, owner_agency_id, origin, part, claim_type, text, value, section_id, quote,
                                          char_start, char_end, page, support)
  values (v_prof.id,
          (select coalesce(max(i.position), -1) + 1 from public.grant_profile_items i
           where i.profile_id = v_prof.id and (i.owner_agency_id is null or i.owner_agency_id = v_agency)), v_agency, 'staff',
          p ->> 'part', 'official_requirement', btrim(p ->> 'text'), nullif(p -> 'value', 'null'::jsonb), v_section.id,
          case when v_at > 0 then substr(v_section.text, v_at, char_length(v_quote)) else btrim(p ->> 'quote') end,
          v_start, case when v_at > 0 then v_start + char_length(v_quote) else v_section.char_end end,
          case when v_at > 0 then greatest(1, (select count(*)::int from public.grant_knowledge_versions v, unnest(v.page_starts) x
                                               where v.id = v_section.version_id and x <= v_start))
               else v_section.page_from end,
          case when v_section.text is not null then 'code' else 'staff' end)
  returning id into v_id;
  update public.grant_profile_reviews r set approved_by = null, approved_at = null, changed_at = clock_timestamp()
  where r.owner_agency_id = v_agency and r.profile_id = v_prof.id;
  perform private.audit(v_agency, null, 'grant_profile_item.add', 'grant_profile_item', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', p ->> 'part', 'section_id', v_section.id,
                       'support', case when v_section.text is not null then 'code' else 'staff' end), (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_item_add(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_profile_item_add(bigint, jsonb) to authenticated;
