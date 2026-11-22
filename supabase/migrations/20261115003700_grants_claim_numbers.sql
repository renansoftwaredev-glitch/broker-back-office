-- Grant intelligence Phase 3 Task 37 (task-37-carries.md note 5; ruling T29-b N-3; fix round 1, rulings T37-a and T37-c): numbers in staff
-- claims, and a brief built again from strategy_approval. Each function re-created here carries its full body from its last migration with
-- only the change named in its comment, its security settings, revokes and grants.
--  * private.grant_claim_valid (from 20261115002910): a staff claim writes no number or number word that its cited sources do not write, read
--    label by label as checkBrief (src/lib/grants/research/check-brief.ts) reads the model's claims: a verified fact from its cited facts,
--    findings and award records; an official requirement from one cited rule, statement or section quote; an analysis or a missing item from
--    every source it cites (an analysis on a pattern writes no number at all). Reason staff_numbers. Code's and the model's claims are unchanged
--    (checkBrief holds them before the save).
--  * public.grant_brief_claim_add (from 20261115002900): staff_numbers is refused with GR031, in words that fit every kind of source; every
--    other reason as before (23514).
--  * public.grant_brief_request (from 20261115002910): at strategy_approval, a brief that is out of date or was approved as Investigate further
--    is built again, and the application moves back to strategy_in_progress in the same transaction, after every guard passed, so a refused
--    request leaves the stage where it was.

-- ---------------------------------------------------------------- the label rules

-- As 20261115002910; new (Task 37, carry 5; fix round 1, T37-a): staff_numbers, checked last, once the claim fits its label, with the sources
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
  -- Task 37 (carry 5; fix round 1, T37-a): a staff claim's numbers, from the cited sources its label reads (checkBrief's rule)
  if p_claim ->> 'origin' = 'staff' then
    with src as (
      select r ->> 'kind' as kind, coalesce(c.claim_type, i.claim_type) as claim_type,
             private.grant_quote_clean(concat_ws(' ', f.claim, f.quote, g.requirement_text, g.explanation, q.requirement_text, i.text, i.quote, c.text,
               case when r ->> 'kind' = 'section' then r ->> 'quote' end, a.recipient_name, a.recipient_state, a.fiscal_year::text,
               trim_scale(a.amount_obligated_cents / 100.0)::text)) as words
      from jsonb_array_elements(v_refs) r
      left join public.grant_facts f on r ->> 'kind' = 'fact' and f.id = (r ->> 'fact_id')::bigint
      left join public.grant_eligibility_findings g on r ->> 'kind' = 'finding' and g.id = (r ->> 'finding_id')::bigint
      left join public.grant_requirements q on r ->> 'kind' = 'requirement' and q.id = (r ->> 'requirement_id')::bigint
      left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
      left join public.grant_brief_claims c on r ->> 'kind' = 'claim' and c.id = (r ->> 'ref_claim_id')::bigint
      left join public.grant_awards a on r ->> 'kind' = 'award' and a.id = (r ->> 'award_id')::bigint
    ), said as (
      select n.v from private.grant_numbers_of(coalesce(p_claim ->> 'text', '')) n (v)
    )
    select case
      -- a verified fact: from its facts, findings and award records, never from a rule
      when v_type = 'verified_fact' then not exists (
        select s.v from said s except
        select x.v from src cross join lateral private.grant_numbers_of(src.words) x (v) where src.kind in ('fact', 'finding', 'award'))
      -- an official requirement: one rule, official statement or section quote writes every number
      when v_type = 'official_requirement' then not exists (select 1 from said) or exists (
        select 1 from src
        where (src.kind in ('requirement', 'section') or (src.kind = 'profile_item' and src.claim_type = 'official_requirement'))
          and not exists (select s.v from said s except select x.v from private.grant_numbers_of(src.words) x (v)))
      -- an analysis built on a pattern writes no number; any other analysis and a missing item, from every cited source
      when v_type = 'reasonable_analysis' and exists (select 1 from src where src.claim_type = 'historical_pattern') then not exists (select 1 from said)
      else not exists (select s.v from said s except select x.v from src cross join lateral private.grant_numbers_of(src.words) x (v))
    end into v_numbers_ok;
    if not v_numbers_ok then
      return 'staff_numbers';
    end if;
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_claim_valid(jsonb, jsonb, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the staff writer

-- As 20261115002900; new (Task 37, carry 5; fix round 1, T37-a): GR031 for staff_numbers, in words that fit every kind of source the claim
-- may cite. Otherwise as 2900: a staff member's claim on a ready brief (spec §10.4),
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
    raise exception 'This number is not in the sources you cited. Write each number as a cited source writes it.' using errcode = 'GR031';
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

-- ---------------------------------------------------------------- building a brief again

-- As 20261115002910; new (fix round 1, rulings T37-c and M-1): at strategy_approval, when the application's newest built brief is out of date
-- or was approved as Investigate further, the brief is built again: once every guard below has passed, the application moves back to
-- strategy_in_progress with its event (written as grant_application_stage_move writes it) in this transaction, so a refused request leaves
-- the stage where it was; the audit row says it moved back. A ready brief waiting for its decision, and one approved as Proceed or Decline,
-- are not built again from there (22023). Otherwise as 2910: asks for a brief of an application (spec §10.2): a building brief on the grant's
-- current research, and its first build_brief job. Any member who reaches the workspace. 42501 for an application the caller does not reach;
-- 22023 for an archived workspace or an application not at strategy_in_progress; GR034 when the decision is INELIGIBLE; GR006 when the grant
-- is Closed; GR050 when the agency has not approved the grant's current research; GR051 when a live grant's approved research is test data. A
-- brief already building is returned as it is; a failed one is not, so asking again starts the next version. Audited. Returns the brief's id.
create or replace function public.grant_brief_request(p_application_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_grant public.grant_opportunities;
  v_prof public.grant_funder_profiles;
  v_agency bigint;
  v_id bigint;
  v_back boolean;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  -- fix round 1 (T37-c, M-1): from strategy_approval only when the newest built brief is out of date or was approved as Investigate further
  v_back := v_app.stage = 'strategy_approval' and exists (
    select 1 from (select b.status, b.recommendation from public.grant_strategy_briefs b
                   where b.application_id = v_app.id and b.status in ('ready', 'approved', 'stale') order by b.version desc limit 1) n
    where n.status = 'stale' or (n.status = 'approved' and n.recommendation = 'investigate'));
  if v_app.stage <> 'strategy_in_progress' and not v_back then
    raise exception 'Start strategy work on this application before building its brief.' using errcode = '22023';
  end if;
  if v_app.eligibility_decision = 'ineligible' then
    raise exception 'This customer is not eligible for this grant, so strategy work cannot start.' using errcode = 'GR034';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_app.client_id);
  if private.grant_opportunity_closed(v_app.opportunity_id, v_agency, now()) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;
  select o.* into v_grant from public.grant_opportunities o where o.id = v_app.opportunity_id;
  select f.* into v_prof from public.grant_funder_profiles f
  where f.opportunity_id = v_grant.id and f.status = 'ready' order by f.version desc, f.id desc limit 1;
  if v_prof.id is null or not private.grant_profile_approved(v_prof.id, v_agency) then
    raise exception 'Approve this grant''s funder research before building a strategy brief.' using errcode = 'GR050';
  end if;
  if v_grant.data_origin = 'live' and v_prof.data_origin <> 'live' then
    raise exception 'This grant''s funder research is test data. Build briefs from live research only.' using errcode = 'GR051';
  end if;

  -- every guard passed: the move back to strategy work, with its event, in this same transaction (as grant_application_stage_move writes it)
  if v_back then
    update public.grant_applications a set stage = 'strategy_in_progress' where a.id = v_app.id;
    insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, 'strategy_approval', 'strategy_in_progress', 'Building the strategy brief again');
  end if;

  select b.id into v_id from public.grant_strategy_briefs b where b.application_id = v_app.id and b.status = 'building';
  if v_id is not null then
    return v_id;
  end if;
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, opportunity_hash, profile_id,
                                            profile_inputs_hash, eligibility_check_id, test_data, requested_by)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_grant.id,
          coalesce((select max(b.version) from public.grant_strategy_briefs b where b.application_id = v_app.id), 0) + 1, v_grant.content_hash,
          v_prof.id, v_prof.inputs_hash, v_app.latest_check_id, v_grant.data_origin <> 'live' or v_prof.data_origin <> 'live', v_me)
  returning id into v_id;
  perform private.grant_job_enqueue('build_brief', jsonb_build_object('brief_id', v_id, 'call', 0), v_app.client_id, 'brief:' || v_id || ':0', now());
  perform private.audit(v_agency, v_app.client_id, 'grant_brief.request', 'grant_strategy_brief', v_id::text, null,
    jsonb_build_object('application_id', v_app.id, 'opportunity_id', v_grant.id, 'profile_id', v_prof.id, 'moved_back', v_back), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_brief_request(bigint) from public, anon, service_role;
grant execute on function public.grant_brief_request(bigint) to authenticated;
