-- Grant intelligence Phase 3 Task 25 (spec §8.3 step 4, §4.9; Review Focus 4; task-25-carries.md): an agency's approval of funder research
-- drafts its eligibility rules, and the completeness review treats them as it treats staff rules. Each function re-created here carries its
-- full body from its newest migration, with only the changes named, its security settings, revokes and grants.
--  * grant_requirements.profile_item_id: the statement a drafted rule came from, so its quote travels with it. The by-origin check requires a
--    document_extract rule to name its agency, review state, statement, section and the grant version it was drafted from. The key is
--    deferrable, as 20261124000102's: an agency or grant delete reaches the rule and its statement on two cascade paths.
--  * private.grant_rule_fits: whether a rule fits its kind as the engine reads it (RULE_SCHEMAS, carry 2). A drafted rule whose kind spec
--    §8.3 does not map, or whose value does not fit, is a hard `other` rule with no parameters, which staff judge by hand.
--  * grant_profile_review_approve (newest body 20261124000058): for each eligibility statement the agency kept (an official requirement, so
--    it has its quote), one pending document_extract rule of the agency, unless it already has one, pending or decided, with the same kind,
--    rule and quote (a unique index; spec §8.3). Owners and admins of the approving agency are told, never the person acting (carry 5).
--  * grant_requirement_decide (20261124000018), grant_requirement_review_approve (20261124000024; GR012's new words), grant_review_counts
--    (20261124000021) and private.grant_rules_recheck (20261124000015, whose origin test is in its insert trigger, 20261124000024) widen
--    origin = 'staff' to origin in ('staff', 'document_extract'). grant_review_counts also returns research_waiting: the ready research the
--    agency reads and has not approved, as its other counts leave out a rejected staff grant.

-- ---------------------------------------------------------------- the column and its checks

alter table public.grant_requirements
  add column profile_item_id bigint, -- a drafted rule's statement (origin document_extract); null for every other rule
  add constraint grant_requirements_profile_item_id_fkey foreign key (profile_item_id) references public.grant_profile_items (id)
    deferrable initially deferred,
  drop constraint grant_requirements_by_origin_check,
  add constraint grant_requirements_by_origin_check check (case origin
    when 'source_field' then owner_agency_id is null and review_state = 'approved' and derived_from_hash is not null
    when 'staff' then owner_agency_id is not null and nullif(btrim(citation_section), '') is not null
    when 'document_extract' then owner_agency_id is not null and review_state is not null and profile_item_id is not null
                                 and nullif(btrim(citation_section), '') is not null and derived_from_hash is not null
    else true end);
create index grant_requirements_profile_item_idx on public.grant_requirements (profile_item_id);
-- a drafted rule once per agency, grant, kind, parameters and quote, whatever its decision (spec §8.3); as grant_requirements_staff_rule_key
create unique index grant_requirements_drafted_rule_key on public.grant_requirements (opportunity_id, owner_agency_id, kind, md5(requirement_text), md5(rule::text))
  where origin = 'document_extract';

-- ---------------------------------------------------------------- the shape check (carry 2)

-- A non-empty JSON array of strings, each matching p_pattern. No value raises an error.
create function private.grant_json_strings(x jsonb, p_pattern text) returns boolean
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(x) is distinct from 'array' then false
              when jsonb_array_length(x) = 0 then false
              else not exists (select 1 from jsonb_array_elements(x) e where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ p_pattern) end;
$$;

-- A JSON whole number from p_lo to p_hi (null: no upper bound). Compared as jsonb, so no value raises an error.
create function private.grant_json_int(x jsonb, p_lo int, p_hi int) returns boolean
language sql immutable set search_path = ''
as $$
  select jsonb_typeof(x) = 'number' and (x #>> '{}') ~ '^-?[0-9]+$' and x >= to_jsonb(p_lo) and (p_hi is null or x <= to_jsonb(p_hi));
$$;

-- Whether r is a rule of p_kind as the engine reads it: RULE_SCHEMAS in src/lib/grants/eligibility/comparators.ts, with STATES
-- (src/lib/grants/facts.ts) and FLAG_PARTS (src/lib/grants/wizard.ts). Only the kinds spec §8.3 drafts: request_range, other and any other
-- kind are false. Stricter than zod in one way: a key the schema does not name fails, so the rule becomes `other` (fail closed).
create function private.grant_rule_fits(p_kind text, r jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(r) is distinct from 'object' then false else coalesce(case p_kind
    when 'applicant_type' then r - 'codes' = '{}' and private.grant_json_strings(r -> 'codes', '^[0-9]{2}$')
    when 'for_profit' then r - 'for_profit' = '{}' and jsonb_typeof(r -> 'for_profit') = 'boolean'
    when 'small_business_size' then
      r - array['standard', 'basis', 'max_employees', 'max_receipts_cents', 'employee_period', 'receipts_years', 'include_affiliates'] = '{}'
      and r -> 'standard' in ('"program"', '"sba_naics"') and r -> 'basis' in ('"employees"', '"receipts"', '"either"', '"both"')
      and (not r ? 'max_employees' or private.grant_json_int(r -> 'max_employees', 1, null))
      and (not r ? 'max_receipts_cents' or private.grant_json_int(r -> 'max_receipts_cents', 1, null))
      and (not r ? 'employee_period' or (jsonb_typeof(r -> 'employee_period') = 'string' and char_length(r ->> 'employee_period') <= 200))
      and (not r ? 'receipts_years' or private.grant_json_int(r -> 'receipts_years', 1, 10))
      and (not r ? 'include_affiliates' or jsonb_typeof(r -> 'include_affiliates') = 'boolean')
      -- F-A7: a program standard says whether affiliates count, and has a limit for each basis it counts
      and (r ->> 'standard' = 'sba_naics'
           or (r ? 'include_affiliates' and (r ->> 'basis' = 'receipts' or r ? 'max_employees') and (r ->> 'basis' = 'employees' or r ? 'max_receipts_cents')))
    when 'location' then
      r - array['states', 'basis'] = '{}'
      and private.grant_json_strings(r -> 'states', '^(AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|PR|GU|VI|AS|MP)$')
      and (not r ? 'basis' or r -> 'basis' in ('"state"', '"service_area"'))
    when 'naics' then r - 'prefixes' = '{}' and private.grant_json_strings(r -> 'prefixes', '^[0-9]{2,6}$')
    when 'max_employees' then r - 'max' = '{}' and private.grant_json_int(r -> 'max', 0, null)
    when 'min_years' then r - 'years' = '{}' and private.grant_json_int(r -> 'years', 0, 200)
    when 'min_revenue' then r - 'cents' = '{}' and private.grant_json_int(r -> 'cents', 0, null)
    when 'max_revenue' then r - 'cents' = '{}' and private.grant_json_int(r -> 'cents', 0, null)
    when 'certification' then
      r - 'name' = '{}'
      and r -> 'name' in ('"woman_owned"', '"minority_owned"', '"veteran_owned"', '"service_disabled_veteran_owned"', '"sba_8a"', '"hubzone"', '"dbe"')
    when 'registration' then r - 'name' = '{}' and r -> 'name' in ('"sam_gov"', '"grants_gov"', '"state_good_standing"')
    when 'cost_share' then
      r - array['required', 'share_pct'] = '{}' and (not r ? 'required' or r -> 'required' = 'true')
      and (not r ? 'share_pct' or (jsonb_typeof(r -> 'share_pct') = 'number' and r -> 'share_pct' > '0' and r -> 'share_pct' <= '1000'))
    else false end, false) end;
$$;
revoke execute on function private.grant_json_strings(jsonb, text), private.grant_json_int(jsonb, int, int), private.grant_rule_fits(text, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- approval drafts the agency's rules

-- As 20261124000058; new (spec §8.3 step 4): the approval drafts the agency's rules from the eligibility statements it kept, audits how many,
-- and tells the agency's owners and admins when any were drafted. A share lock on the profile, so no statement is added or removed while the
-- approval runs, and GR033 when the agency added or removed a statement after the review was saved. An owner or admin approves the caller's
-- agency's saved review (§8.3 step 3; self-approval allowed, both people recorded). GR004 for staff; 22023 before a review is saved; GR033
-- when the research changed after the review was saved. Approving an approved review changes nothing. The assigned staff of the agency's open
-- applications on the grant are told.
create or replace function public.grant_profile_review_approve(p_profile_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_review public.grant_profile_reviews;
  v_drafted int;
begin
  perform private.grant_knowledge_require_admin(v_agency);
  -- for share: grant_profile_item_add and _remove lock the profile for update, so the review read next is the last word
  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id and f.status = 'ready' for share;
  if not found then
    raise exception 'This research changed after the review was saved. Open it again before approving.' using errcode = 'GR033';
  end if;
  select r.* into v_review from public.grant_profile_reviews r where r.owner_agency_id = v_agency and r.profile_id = v_prof.id for update;
  if not found or v_review.reviewed_at is null then
    raise exception 'Save the review of this research before approving it.' using errcode = '22023';
  end if;
  if v_review.inputs_hash is distinct from v_prof.inputs_hash then
    raise exception 'This research changed after the review was saved. Open it again before approving.' using errcode = 'GR033';
  end if;
  if v_review.approved_at is not null then
    return;
  end if;
  -- a statement this agency added or removed after the save (item_add and item_remove set changed_at)
  if v_review.changed_at > v_review.reviewed_at then
    raise exception 'This research changed after the review was saved. Open it again before approving.' using errcode = 'GR033';
  end if;

  update public.grant_profile_reviews r set approved_by = (select auth.uid()), approved_at = now() where r.id = v_review.id;
  -- each eligibility statement the agency kept (its own included), as the agency's pending rule; a kind spec §8.3 does not map, or a value
  -- that does not fit its kind, is a hard `other` rule. created_by stays null: no person wrote it, so no "a rule you wrote" notice.
  insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity,
                                         origin, review_state, derived_from_hash, profile_item_id)
  select o.id, v_agency, case when d.fits then i.value ->> 'kind' else 'other' end, case when d.fits then i.value -> 'rule' else '{}' end, i.quote,
         coalesce(k.source_url, o.official_url), left(concat_ws(', ', coalesce(nullif(btrim(s.heading), ''), k.title), 'page ' || i.page), 300),
         'hard', 'document_extract', 'pending', v_prof.opportunity_hash, i.id
  from public.grant_profile_visible_items(v_prof.id, v_agency) i
  join public.grant_knowledge_sections s on s.id = i.section_id
  join public.grant_knowledge_items k on k.id = s.item_id
  join public.grant_opportunities o on o.id = v_prof.opportunity_id
  cross join lateral (select private.grant_rule_fits(i.value ->> 'kind', i.value -> 'rule') as fits) d
  where i.part = 'eligibility' and i.claim_type = 'official_requirement'
  order by i.position, i.id
  on conflict (opportunity_id, owner_agency_id, kind, md5(requirement_text), md5(rule::text)) where origin = 'document_extract' do nothing;
  get diagnostics v_drafted = row_count;
  perform private.audit(v_agency, null, 'grant_profile_review.approve', 'grant_profile_review', v_review.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'opportunity_id', v_prof.opportunity_id, 'inputs_hash', v_prof.inputs_hash,
                       'rules_drafted', v_drafted), (select auth.uid()));
  perform private.grant_profile_notify(v_prof.opportunity_id, v_agency,
    'Funder research for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_prof.opportunity_id) || ' is approved',
    'grant_profile_approved:' || v_prof.id);
  -- carry 5: the agency's owners and admins decide the drafted rules in the requirement review
  if v_drafted > 0 then
    perform private.grant_review_notify(v_agency, private.grant_agency_admins(v_agency),
      'Eligibility rules drafted from the funder research for '
        || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_prof.opportunity_id) || ' are waiting for review.',
      '/' || v_prof.opportunity_id || '/requirements', 'grant_review:drafted_rules:' || v_prof.id);
  end if;
end;
$$;
revoke execute on function public.grant_profile_review_approve(bigint) from public, anon, service_role;
grant execute on function public.grant_profile_review_approve(bigint) to authenticated;

-- ---------------------------------------------------------------- the completeness review treats drafted rules as staff rules (§4.9)

-- As 20261124000018_grants_review_fix.sql; new: a drafted rule (document_extract) is decided as a staff rule is. A rejection reopens the
-- agency's review of the grant's current version (C-1), audited. 42501 for another agency's rule (or none); 22023 for a source-field rule,
-- one decided for this version, no decision or a rejection without a note; GR004 for staff. Audited with the rule, the decision and the note.
create or replace function public.grant_requirement_decide(p_id bigint, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_before text;
  v_state text;
  v_opportunity bigint;
  v_hash text;
  v_review public.grant_requirement_reviews;
  v_me uuid := (select auth.uid());
begin
  select q.owner_agency_id into v_agency from public.grant_requirements q where q.id = p_id;
  if not found or (v_agency is not null and not private.is_agency_member(v_agency)) then
    raise exception 'rule not found' using errcode = '42501';
  end if;
  if v_agency is null then
    raise exception 'A rule from an official field is not approved or rejected.' using errcode = '22023';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_approve is null or (not p_approve and nullif(btrim(p_note), '') is null) then
    raise exception 'A rule is approved or rejected, and a rejection needs its note.' using errcode = '22023';
  end if;

  select q.review_state into v_before from public.grant_requirements q where q.id = p_id for update;
  v_state := case when p_approve then 'approved' else 'rejected' end;
  update public.grant_requirements q
  set review_state = v_state, reviewed_by = v_me, reviewed_at = now(), approved_hash = case when p_approve then o.content_hash end,
      review_note = nullif(btrim(p_note), '')
  from public.grant_opportunities o
  where q.id = p_id and o.id = q.opportunity_id and q.origin in ('staff', 'document_extract')
    and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))
  returning q.opportunity_id, o.content_hash into v_opportunity, v_hash;
  if not found then
    raise exception 'Only a pending staff rule is approved or rejected.' using errcode = '22023';
  end if;
  perform private.audit(v_agency, null, 'grant_requirement.decide', 'grant_requirement', p_id::text, jsonb_build_object('review_state', v_before),
    jsonb_build_object('review_state', v_state, 'note', nullif(btrim(p_note), '')), v_me);

  -- C-1 (R2): the sentence the rule resolved is open again; the review waits for a new save, then a new approval
  if not p_approve then
    select * into v_review from public.grant_requirement_reviews r
    where r.owner_agency_id = v_agency and r.opportunity_id = v_opportunity and r.content_hash = v_hash for update;
    if found and (v_review.eligibility_text_resolved or v_review.outcome = 'complete' or v_review.approved_at is not null) then
      update public.grant_requirement_reviews r
      set eligibility_text_resolved = false, outcome = 'incomplete', approved_by = null, approved_at = null
      where r.id = v_review.id;
      perform private.audit(v_agency, null, 'grant_requirement_review.reopen', 'grant_requirement_review', v_review.id::text,
        jsonb_build_object('outcome', v_review.outcome, 'eligibility_text_resolved', v_review.eligibility_text_resolved,
                           'approved', v_review.approved_at is not null),
        jsonb_build_object('outcome', 'incomplete', 'eligibility_text_resolved', false, 'approved', false, 'rule_id', p_id,
                           'why', 'A staff rule on the grant was rejected'), v_me);
    end if;
  end if;
end;
$$;

revoke execute on function public.grant_requirement_decide(bigint, boolean, text) from public, anon;
grant execute on function public.grant_requirement_decide(bigint, boolean, text) to authenticated;

-- As 20261124000024_grants_decision_safety.sql; new: a drafted rule (document_extract) counts as a staff rule in the GR013 belt and the GR012
-- check, and GR012 names both. 42501 for another agency's review (or none); GR004 for staff; GR013 when the record changed after the review
-- was saved or a rule was rejected since; GR007 while no source was read, official documents are missing, the eligibility text is
-- unresolved, the review is incomplete or the record was never read in full; GR012 while the agency has a staff or drafted rule on the
-- record waiting for a decision (pending, or approved for an older version). Approving an approved review changes nothing. Audited.
create or replace function public.grant_requirement_review_approve(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_review public.grant_requirement_reviews;
  v_record public.grant_opportunities;
  v_me uuid := (select auth.uid());
begin
  select * into v_review from public.grant_requirement_reviews r where r.id = p_id;
  if not found or not private.is_agency_member(v_review.owner_agency_id) then
    raise exception 'review not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_review.owner_agency_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select * into v_review from public.grant_requirement_reviews r where r.id = p_id for update;
  -- for share: the worker's upsert cannot move the version while this approval runs
  select o.* into v_record from public.grant_opportunities o where o.id = v_review.opportunity_id for share;
  if v_review.content_hash is distinct from v_record.content_hash then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  if exists (select 1 from public.grant_requirements q
             where q.opportunity_id = v_review.opportunity_id and q.owner_agency_id = v_review.owner_agency_id
               and q.origin in ('staff', 'document_extract') and q.review_state = 'rejected' and q.reviewed_at >= v_review.reviewed_at) then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  if jsonb_array_length(v_review.sources_read) = 0 or v_review.missing_sources <> '[]' or not v_review.eligibility_text_resolved
     or v_review.outcome <> 'complete' or (v_record.source_key = 'grants_gov' and v_record.detail_retrieved_at is null) then
    raise exception 'This review cannot be approved while official documents are missing.' using errcode = 'GR007';
  end if;
  if exists (select 1 from public.grant_requirements q
             where q.opportunity_id = v_review.opportunity_id and q.owner_agency_id = v_review.owner_agency_id
               and q.origin in ('staff', 'document_extract')
               and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from v_review.content_hash))) then
    raise exception 'Approve or reject each staff or drafted rule on this grant before approving the review.' using errcode = 'GR012';
  end if;
  if v_review.approved_at is not null then
    return;
  end if;

  update public.grant_requirement_reviews r set approved_by = v_me, approved_at = now() where r.id = p_id;
  perform private.audit(v_review.owner_agency_id, null, 'grant_requirement_review.approve', 'grant_requirement_review', p_id::text, null,
    jsonb_build_object('opportunity_id', v_review.opportunity_id, 'content_hash', v_review.content_hash), v_me);
end;
$$;

revoke execute on function public.grant_requirement_review_approve(bigint) from public, anon;
grant execute on function public.grant_requirement_review_approve(bigint) to authenticated;

-- As 20261124000015_grants_applications.sql, unchanged: its origin test is in the triggers. An approved requirement review, a staff or
-- drafted rule approved or rejected (again, for a new version) or added, or a staff record's own review.
create or replace function private.grant_rules_recheck() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'grant_opportunities' then
    perform private.grant_recheck_open(new.id, null, 'opportunity_change');
  else
    perform private.grant_recheck_open(new.opportunity_id, new.owner_agency_id, 'review_approved');
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_rules_recheck() from public, anon, authenticated, service_role;
-- As 20261124000024; new: a drafted rule added re-checks the agency's open applications on the grant, as a staff rule added does. The decision
-- trigger (grant_requirements_recheck, origin <> 'source_field') already covers a drafted rule.
drop trigger grant_requirements_added_recheck on public.grant_requirements;
create trigger grant_requirements_added_recheck after insert on public.grant_requirements
  for each row when (new.origin in ('staff', 'document_extract')) execute function private.grant_rules_recheck();

-- ---------------------------------------------------------------- the Review menu's count

-- As 20261124000021_grants_judgements_fix.sql; new: `rules` counts drafted rules as staff rules, and `research_waiting` counts the ready
-- research the agency reads (public, or on its own grant) and has not approved for its current statements, leaving out a rejected staff
-- grant's, as the other counts do. 42501 for a client the caller does not reach; GR004 for staff.
create or replace function public.grant_review_counts(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency bigint;
begin
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id and c.id in (select private.accessible_client_ids());
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  return jsonb_build_object(
    'grants', (select count(*) from public.grant_opportunities o where o.owner_agency_id = v_agency and o.review_state = 'pending'),
    'rules', (select count(*) from public.grant_requirements q join public.grant_opportunities o on o.id = q.opportunity_id
              where q.owner_agency_id = v_agency and q.origin in ('staff', 'document_extract') and o.review_state is distinct from 'rejected'
                and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))),
    'reviews', (select count(*) from public.grant_requirement_reviews r
                join public.grant_opportunities o on o.id = r.opportunity_id and o.content_hash = r.content_hash
                where r.owner_agency_id = v_agency and r.approved_at is null and o.review_state is distinct from 'rejected'),
    'rechecks', (select count(*) from public.grant_opportunities o
                 where o.owner_agency_id = v_agency and o.review_state = 'approved' and o.recheck_due <= now()),
    'disposals', (select count(*) from public.grant_retention_documents(p_client_id) d where d.due),
    'judgements', (select count(*) from public.grant_judgements_waiting(p_client_id, null)),
    'research_waiting', (select count(*) from public.grant_funder_profiles f join public.grant_opportunities o on o.id = f.opportunity_id
                         where f.status = 'ready' and (o.owner_agency_id is null or o.owner_agency_id = v_agency)
                           and o.review_state is distinct from 'rejected'
                           and not exists (select 1 from public.grant_profile_reviews r
                                           where r.profile_id = f.id and r.owner_agency_id = v_agency and r.approved_at is not null
                                             and r.inputs_hash = f.inputs_hash)));
end;
$$;

revoke execute on function public.grant_review_counts(bigint) from public, anon, service_role;
grant execute on function public.grant_review_counts(bigint) to authenticated;
