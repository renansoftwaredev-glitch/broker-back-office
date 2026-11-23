-- Grant intelligence Phase 3 Task 29 fix round 1 (task-29-review.md; ruling T29-a). Each function re-created here carries its full body from
-- 20261124000119 with only the changes named in its comment, its security settings, revokes and grants.
--  * I-1: private.grant_claim_valid holds a section reference's quote to its section (length, found in the stored text, the number rule).
--  * I-2: grant_strategy_briefs.fail_code and public.grant_brief_fail (service role): a building brief that cannot be built ends failed, and
--    its requester is told (owners and admins too when the monthly AI limit stopped it, spec §15.1). grant_brief_request already starts a new
--    version when the last one failed; only a building brief is returned.
--  * (a): needed_fact_key takes every grant_facts key (FACT_CATALOGUE), not only the six the eligibility engine reads.
--  * (b) and M-3: grant_brief_request raises GR050 when the agency has not approved the grant's current research, and GR051 when a live grant's
--    approved research is test data.
--  * (c): unchanged. A requirement reference still needs a rule approved for the grant as it is now (grants_p3_briefs.test.sql pins it).
--  * (d): grant_brief_claim_remove removes the claims built on the removed one, through a chain.
--  * (e): a brief's research run and a run's brief are bound to the workspace: grant_research_runs gains unique (workspace_id, id).
--  * M-5: only a missing-evidence claim names what is missing.

-- ---------------------------------------------------------------- columns and checks

alter table public.grant_strategy_briefs
  add column fail_code text check (fail_code in ('inputs_changed', 'cap_reached', 'save_refused', 'job_failed')),
  add constraint grant_strategy_briefs_failed_check check ((status = 'failed') = (fail_code is not null));

alter table public.grant_brief_claims
  drop constraint grant_brief_claims_needed_fact_key_check,
  -- FACT_CATALOGUE (facts.ts)
  add constraint grant_brief_claims_needed_fact_key_check check (needed_fact_key in ('legal_name', 'entity_type', 'state', 'city', 'service_area', 'naics', 'founded_on', 'website', 'activities', 'annual_revenue', 'average_annual_receipts', 'employees', 'has_affiliates', 'affiliate_employees', 'affiliate_receipts', 'budget_capacity', 'matching_funds', 'financial_history', 'existing_funding', 'desired_amount', 'intended_use', 'project_summary', 'project_start', 'project_end', 'expected_outcomes', 'beneficiaries', 'impact', 'registrations', 'certifications', 'size_standard', 'past_grants', 'staff_experience', 'prior_outcomes', 'resources')),
  add constraint grant_brief_claims_needed_check check (claim_type = 'missing_evidence' or num_nonnulls(needed_fact_key, needed_doc_kind, needed_other) = 0);

-- (e): a workspace-bound key needs unique (workspace_id, id) on its target (global constraints); a public step's run has no workspace, so no
-- brief can name it
alter table public.grant_research_runs add constraint grant_research_runs_workspace_id_id_key unique (workspace_id, id);
alter table public.grant_strategy_briefs
  drop constraint grant_strategy_briefs_research_run_id_fkey,
  add constraint grant_strategy_briefs_research_run_id_fkey foreign key (workspace_id, research_run_id)
    references public.grant_research_runs (workspace_id, id) on delete set null (research_run_id);
drop index public.grant_strategy_briefs_run_idx;
create index grant_strategy_briefs_run_idx on public.grant_strategy_briefs (workspace_id, research_run_id);
alter table public.grant_research_runs
  drop constraint grant_research_runs_brief_id_fkey,
  add constraint grant_research_runs_brief_id_fkey foreign key (workspace_id, brief_id)
    references public.grant_strategy_briefs (workspace_id, id) on delete set null (brief_id);
drop index public.grant_research_runs_brief_idx;
create index grant_research_runs_brief_idx on public.grant_research_runs (workspace_id, brief_id);

-- ---------------------------------------------------------------- the label rules

-- null when the claim fits its label, otherwise the reason (a code). p_claim is a claim row as jsonb (brief_id, claim_type, origin, computed,
-- needed_*; id when stored); p_refs its references as rows (kind and the one target column, quote). Read as p_agency_id sees the research:
-- a statement or a section counts only from research of the brief's grant that the agency approved (private.grant_profile_approved), a
-- statement only as the agency sees it (not removed, not on a removed one's chain, not another agency's own), and a rule only when approved
-- for the grant as it is now. A statement carried forward on the same-hash path may still cite an older version's section: it stands as
-- the agency's approved research states it. A section cited directly must be of a version that research read (carry 2). A quote a section
-- reference stores must be one its document's licence allows, as grant_profile_save requires. No API role calls it.
-- As 20261124000119; new (fix round 1, I-1): a quote a section reference stores is held to its section as grant_profile_item_add holds a
-- staff statement's: cleaned by private.grant_quote_clean, at least 30 characters and 4 words (section_quote_short), found in the section's
-- stored text by private.grant_ai_quote_in (section_quote_not_found; a section whose text is not stored cannot be quoted), and an official
-- requirement that rests on section quotes alone writes every number of its words in one of them (private.grant_claim_numbers_in,
-- claim_numbers; Review Focus 1). The licence's word limit counts the cleaned quote.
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
  return null;
end;
$$;
revoke execute on function private.grant_claim_valid(jsonb, jsonb, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the member writers

-- Asks for a brief of an application (spec §10.2): a building brief on the grant's current research, and its first build_brief job. Any
-- member who reaches the workspace. 42501 for an application the caller does not reach; 22023 for an archived workspace or an application not
-- at strategy_in_progress; GR034 when the decision is INELIGIBLE; GR006 when the grant is Closed; GR050 when the agency has not approved the
-- grant's current research (an approval of an older version does not count, carry 6); GR051 when a live grant's approved research is test
-- data (carry 5: a test grant builds from its own test research, and its brief is test data). A brief already building is returned as it is;
-- a failed one is not, so asking again starts the next version. Audited. Returns the brief's id.
-- As 20261124000119; new (fix round 1, ruling T29-a (b) and M-3): GR050 and GR051 in place of GR033 and GR008, whose words were about
-- something else.
create or replace function public.grant_brief_request(p_application_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_grant public.grant_opportunities;
  v_prof public.grant_funder_profiles;
  v_agency bigint;
  v_id bigint;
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
  if v_app.stage <> 'strategy_in_progress' then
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
    jsonb_build_object('application_id', v_app.id, 'opportunity_id', v_grant.id, 'profile_id', v_prof.id), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_brief_request(bigint) from public, anon, service_role;
grant execute on function public.grant_brief_request(bigint) to authenticated;

-- A staff member removes a claim of a ready brief, with why (1 to 1,000 characters, no promise or odds: GR044). The claim keeps its words and
-- references, with who removed it, when and why. 42501 for a claim the caller does not reach; 22023 for no note or a brief that is not ready;
-- removing a removed claim changes nothing. Audited.
-- As 20261124000119; new (fix round 1, ruling T29-a (d)): every live claim of the brief that cites the removed one, directly or through a
-- chain of claims, is removed with it, by the same person, with the note "Removed because the statement it builds on was removed." (spec
-- §6.4: what an analysis builds on must exist). The audit row names them (chained).
create or replace function public.grant_brief_claim_remove(p_claim_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_claim public.grant_brief_claims;
  v_status text;
  v_chained bigint[];
  v_me uuid := (select auth.uid());
begin
  select c.* into v_claim from public.grant_brief_claims c
  where c.id = p_claim_id and c.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'statement not found' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A statement is removed with a note saying why.' using errcode = '22023';
  end if;
  if private.grant_banned_words(p_note) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  select b.status into v_status from public.grant_strategy_briefs b where b.id = v_claim.brief_id for update;
  if v_status <> 'ready' then
    raise exception 'Statements are removed from a ready brief, before it is approved.' using errcode = '22023';
  end if;
  update public.grant_brief_claims c set removed_by = v_me, removed_at = now(), remove_note = btrim(p_note)
  where c.id = v_claim.id and c.removed_at is null;
  if found then
    with recursive built_on (id) as (
      select r.claim_id from public.grant_brief_claim_refs r where r.brief_id = v_claim.brief_id and r.ref_claim_id = v_claim.id
      union
      select r.claim_id from public.grant_brief_claim_refs r join built_on b on r.ref_claim_id = b.id where r.brief_id = v_claim.brief_id
    ), gone as (
      update public.grant_brief_claims c
      set removed_by = v_me, removed_at = now(), remove_note = 'Removed because the statement it builds on was removed.'
      where c.id in (select b.id from built_on b) and c.removed_at is null
      returning c.id
    )
    select coalesce(array_agg(g.id order by g.id), '{}') into v_chained from gone g;
    perform private.audit((select k.agency_id from public.clients k where k.id = v_claim.client_id), v_claim.client_id, 'grant_brief_claim.remove',
      'grant_brief_claim', v_claim.id::text, null,
      jsonb_build_object('brief_id', v_claim.brief_id, 'note', btrim(p_note), 'chained', to_jsonb(v_chained)), v_me);
  end if;
end;
$$;
revoke execute on function public.grant_brief_claim_remove(bigint, text) from public, anon, service_role;
grant execute on function public.grant_brief_claim_remove(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the worker's writers (service role, P7)

-- I-2: a building brief that cannot be built ends failed, with why: inputs_changed (its inputs changed between calls), cap_reached (the
-- monthly AI limit), save_refused (the save was refused) or job_failed (its job ran out of tries). Its requester is told it could not be
-- built and what to do next; at the AI limit the client's owners and admins are told too, since only they can raise it (spec §15.1). The
-- next grant_brief_request starts a new version. 22023 for another code or a brief that is not building.
create function public.grant_brief_fail(p_brief_id bigint, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
begin
  if coalesce(p_code, '') not in ('inputs_changed', 'cap_reached', 'save_refused', 'job_failed') then
    raise exception 'A brief fails with inputs_changed, cap_reached, save_refused or job_failed.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built can fail.' using errcode = '22023';
  end if;
  update public.grant_strategy_briefs b set status = 'failed', fail_code = p_code where b.id = v_brief.id;
  perform private.grant_notify(v_brief.client_id,
    array[v_brief.requested_by] || case when p_code = 'cap_reached' then private.grant_admins(v_brief.client_id) else '{}'::uuid[] end,
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
      || ' could not be built' || case p_code
        when 'cap_reached' then '. This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.'
        when 'inputs_changed' then ': its facts or research changed while it was being built. Ask for it again.'
        else '. Ask for it again.' end,
    '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_failed:' || v_brief.id);
end;
$$;
revoke execute on function public.grant_brief_fail(bigint, text) from public, anon, authenticated;
grant execute on function public.grant_brief_fail(bigint, text) to service_role;
