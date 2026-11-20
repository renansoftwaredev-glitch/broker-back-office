-- Grant intelligence Phase 3 Task 37 (task-37-carries.md note 5; ruling T29-b N-3): numbers in staff claims. Each function re-created here
-- carries its full body from its last migration with only the change named in its comment, its security settings, revokes and grants.
--  * private.grant_claim_valid (from 20261115002910): a staff claim that cites a rule or a research statement writes no number or number word
--    that one of them does not write (the rule's text; the statement's quote, or its own words when it has none, as a pattern's). Reason
--    staff_numbers. Code's and the model's claims are unchanged (checkBrief holds them before the save), and so is a staff claim citing neither.
--  * public.grant_brief_claim_add (from 20261115002900): staff_numbers is refused with GR031's words, every other reason as before (23514).

-- ---------------------------------------------------------------- the label rules

-- As 20261115002910; new (Task 37, carry 5): staff_numbers, checked last, once the claim fits its label. Otherwise as 2910: null when the claim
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
                       and private.grant_claim_numbers_in(coalesce(p_claim ->> 'text', ''), r ->> 'quote')) then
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
  -- Task 37 (carry 5): a staff claim citing a rule or a research statement writes no number that none of them writes
  if p_claim ->> 'origin' = 'staff'
     and exists (select 1 from jsonb_array_elements(v_refs) r where r ->> 'kind' in ('requirement', 'profile_item'))
     and exists (
       select c.v from private.grant_numbers_of(coalesce(p_claim ->> 'text', '')) c (v)
       except
       select s.v from jsonb_array_elements(v_refs) r
       left join public.grant_requirements q on r ->> 'kind' = 'requirement' and q.id = (r ->> 'requirement_id')::bigint
       left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
       cross join lateral private.grant_numbers_of(private.grant_quote_clean(coalesce(q.requirement_text, i.quote, i.text, ''))) s (v)
       where r ->> 'kind' in ('requirement', 'profile_item')) then
    return 'staff_numbers';
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_claim_valid(jsonb, jsonb, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the staff writer

-- As 20261115002900; new (Task 37, carry 5): GR031 for staff_numbers. Otherwise as 2900: a staff member's claim on a ready brief (spec §10.4),
-- with its references, held to its label by private.grant_claim_valid. p: section, claim_type, text, confidence, needed_fact_key,
-- needed_doc_kind, needed_other and refs (each { kind, id, quote, char_start, char_end }; a claim reference names a claim of the same brief by
-- its id). It goes last in its section; needs is set by its section (spec §10.1). Staff write no computed numbers, so no pattern. 42501 for a
-- brief the caller does not reach; 22023 for a brief that is not ready or a malformed p; GR044 for a promise or odds in its words; 23514 for
-- sources that do not fit its label (the reason in the message). Audited. Returns its id.
create or replace function public.grant_brief_claim_add(p_brief_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_refs jsonb := coalesce(p -> 'refs', '[]');
  v_agency bigint;
  v_id bigint;
  v_bad text;
  v_me uuid := (select auth.uid());
begin
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.id = p_brief_id and b.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'brief not found' using errcode = '42501';
  end if;
  if v_brief.status <> 'ready' then
    raise exception 'Statements are added to a ready brief, before it is approved.' using errcode = '22023';
  end if;
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'section', 'claim_type', 'text', 'confidence', 'needed_fact_key', 'needed_doc_kind', 'needed_other', 'refs'))
     or jsonb_typeof(v_refs) <> 'array' or jsonb_array_length(v_refs) > 10
     or exists (select 1 from jsonb_array_elements(v_refs) r
                where jsonb_typeof(r) <> 'object' or jsonb_typeof(r -> 'id') is distinct from 'number'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(r) = 'object' then r else '{}' end) k
                              where k not in ('kind', 'id', 'quote', 'char_start', 'char_end'))) then
    raise exception 'A statement takes its section, label, words and up to ten sources.' using errcode = '22023';
  end if;
  if private.grant_banned_words(p ->> 'text') or private.grant_banned_words(p ->> 'needed_other') then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_brief.client_id);

  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, confidence, needed_fact_key,
                                         needed_doc_kind, needed_other, needs)
  values (v_brief.client_id, v_brief.workspace_id, v_brief.id, p ->> 'section',
          coalesce((select max(c.position) + 1 from public.grant_brief_claims c where c.brief_id = v_brief.id and c.section = p ->> 'section'), 0),
          p ->> 'claim_type', p ->> 'text', 'staff', p ->> 'confidence', p ->> 'needed_fact_key', p ->> 'needed_doc_kind', p ->> 'needed_other',
          case p ->> 'section' when 'objectives' then 'ask_client' when 'budget' then 'grant_professional' else 'none' end)
  returning id into v_id;
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id,
                                             award_id, section_id, ref_claim_id, quote, char_start, char_end)
  select v_brief.client_id, v_brief.workspace_id, v_brief.id, v_id, r ->> 'kind',
         case when r ->> 'kind' = 'fact' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'finding' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'requirement' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'profile_item' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'award' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'section' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'claim' then (r ->> 'id')::bigint end, r ->> 'quote', (r ->> 'char_start')::int, (r ->> 'char_end')::int
  from jsonb_array_elements(v_refs) r;
  v_bad := private.grant_claim_valid((select to_jsonb(c) from public.grant_brief_claims c where c.id = v_id),
             coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from public.grant_brief_claim_refs r where r.claim_id = v_id), '[]'), v_agency);
  if v_bad = 'staff_numbers' then
    raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
  end if;
  if v_bad is not null then
    raise exception 'This statement''s sources do not fit its label (%).', v_bad using errcode = '23514';
  end if;
  perform private.audit(v_agency, v_brief.client_id, 'grant_brief_claim.add', 'grant_brief_claim', v_id::text, null,
    jsonb_build_object('brief_id', v_brief.id, 'section', p ->> 'section', 'claim_type', p ->> 'claim_type', 'refs', jsonb_array_length(v_refs)), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_brief_claim_add(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_brief_claim_add(bigint, jsonb) to authenticated;
