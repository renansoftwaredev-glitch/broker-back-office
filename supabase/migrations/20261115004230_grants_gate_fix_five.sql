-- Grant intelligence Phase 3 Task 42d, part 5 (task-42d-brief.md items 1 to 4, 8 and 9; rulings T42b-a, T42c-a, T42c-b, T42c-d). Each
-- function re-created here carries its full newest body with only the change named, its security settings, revokes and grants.
--  * grant_eligibility_findings.cause (new): the engine's cause of an unknown finding (NvReason; check-service.ts findingCauses), so the brief
--    tells the agency's own gaps from the client's (item 1). public.grant_check_save (from 20261114002800) stores it. Rows saved before it
--    stay null (nothing is deployed).
--  * needs_fact_key and needs_doc_kind (new) on grant_requirements and grant_profile_items: the need a rule or statement creates, filled by
--    code only where its kind says it (private.grant_rule_need_key: the one fact an eligibility rule's kind reads; a submission rule's
--    attachment kind), never guessed, the rest null (item 3, ruling T42c-a). The triggers fill them on every write.
--  * public.grant_profile_visible_items (from 20261115002200): its body is bound when it is made, so it is made again to return the new
--    columns (an unchanged body).
--  * private.grant_need_differs, private.grant_evidence_held, private.grant_known_fact_ids (new): needDiffers, heldEvidence and knownFacts in
--    SQL, pinned by one shared case table (tests/fixtures/grants/twin-cases.json).
--  * private.grant_claim_valid (from 20261115004220): a missing-evidence claim naming another need than a cited typed rule or statement is
--    refused (cause_need_differs, item 3); a staff claim asking for evidence already given is refused (item 4, ruling T42c-b); a verified
--    fact cites only its key's newest fact (item 9, Minor 8); and a code pattern is held to the award numbers the build read, when the save
--    passes them (item 8, Minor 5).
--  * public.grant_brief_save (from 20261115002900): takes the numbers the build read (award_numbers), holds the patterns to them, and marks
--    the brief stale when the grant's linked records changed since, so a change during the last paid call never throws the work away.
--  * public.grant_signoff_add (from 20261115003300): refuses evidence:<claim_id> for the agency's own work (needs agency), since that sign-off
--    says the client gave the evidence (item 2, ruling T42b-a (5)).

-- ---------------------------------------------------------------- the finding's cause (item 1)

alter table public.grant_eligibility_findings add column cause text,
  add constraint grant_eligibility_findings_cause_check check (
    -- NV_REASONS (types.ts)
    cause in ('not_reviewed', 'missing_documents', 'text_unresolved', 'missing_facts', 'facts_to_confirm', 'source_stale', 'rule_pending')),
  add constraint grant_eligibility_findings_cause_unknown_check check (cause is null or outcome = 'unknown');

-- As 20261114002800_grants_residual.sql; new (Task 42d, ruling T42b-a): each finding's cause, as runCheck gives it (findingCauses).
-- From 2800: GR047 for an Eligible check without its agency's approved, complete review of the record's current version, without that
-- version, on test data, or on a Grants.gov record never read in full. After GR006, before writing.
create or replace function public.grant_check_save(p_application_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_ws public.grant_workspaces;
  v_record public.grant_opportunities;
  v_bad text;
  v_at timestamptz;
  v_latest timestamptz;
  v_id bigint;
  v_new text := p ->> 'decision';
  v_stage text;
  v_task bigint;
  v_items int;
  v_link text;
  v_company text;
  v_title text;
  v_words constant jsonb := '{"eligible": "Eligible", "ineligible": "Ineligible", "needs_verification": "Needs verification"}';
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A check is a JSON object.' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['decision', 'reasons', 'opportunity_status', 'readiness', 'days_left', 'requirement_review_id', 'opportunity_hash',
                        'facts_used', 'engine_version', 'trigger', 'checked_by', 'checked_at', 'findings', 'what_changed']) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['checked_at']);
  v_at := (p ->> 'checked_at')::timestamptz;
  if v_at is null or v_at > now() + interval '1 minute' then
    raise exception 'A check needs the time it read its data, and not one in the future.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p -> 'findings', '[]')) <> 'array' or jsonb_typeof(coalesce(p -> 'reasons', '[]')) <> 'array' then
    raise exception 'Findings and reasons are lists.' using errcode = '22023';
  end if;
  select * into v_app from public.grant_applications a where a.id = p_application_id for update;
  if not found then
    raise exception 'application not found' using errcode = '22023';
  end if;
  -- T23-c (R3): a check of an application whose grant is certainly closed is never saved, so it keeps its decision, stage and task
  if private.grant_application_closed(v_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;
  -- E1 (foundation check): a backstop for ELIGIBLE (R2), whoever saves it. It checks only that the check names its agency's approved, complete
  -- review of the record's current version and that version, that the record is live (F4) and, from Grants.gov, read in full (F-A1).
  -- Freshness, staff-record approval, the hard applicant rule and confirmed facts stay the engine's: every caller saves through runCheck.
  if v_new = 'eligible' then
    -- for share: the worker's upsert cannot move the version while this save runs
    select o.* into v_record from public.grant_opportunities o where o.id = v_app.opportunity_id for share;
    if not exists (select 1 from public.grant_requirement_reviews r join public.clients c on c.id = v_app.client_id
                   where r.id = (p ->> 'requirement_review_id')::bigint and r.opportunity_id = v_app.opportunity_id and r.owner_agency_id = c.agency_id
                     and r.content_hash = v_record.content_hash and r.approved_at is not null and r.outcome = 'complete') then
      raise exception 'An Eligible check names its agency''s approved, complete review of this version of the grant.' using errcode = 'GR047';
    end if;
    if p ->> 'opportunity_hash' is distinct from v_record.content_hash then
      raise exception 'An Eligible check names the version of the grant it read.' using errcode = 'GR047';
    end if;
    if v_record.data_origin <> 'live' then
      raise exception 'Test data is never Eligible.' using errcode = 'GR047';
    end if;
    if v_record.source_key = 'grants_gov' and v_record.detail_retrieved_at is null then
      raise exception 'A Grants.gov record never read in full is never Eligible.' using errcode = 'GR047';
    end if;
  end if;

  insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, reasons, opportunity_status,
    readiness, days_left, requirement_review_id, opportunity_hash, facts_used, engine_version, trigger, checked_by, checked_at)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_app.opportunity_id, v_new,
          array(select jsonb_array_elements_text(coalesce(p -> 'reasons', '[]'))), p ->> 'opportunity_status', p ->> 'readiness',
          (p ->> 'days_left')::int, (p ->> 'requirement_review_id')::bigint, p ->> 'opportunity_hash',
          coalesce(nullif(p -> 'facts_used', 'null'), '[]'), p ->> 'engine_version', p ->> 'trigger', (p ->> 'checked_by')::uuid, v_at)
  returning id into v_id;
  insert into public.grant_eligibility_findings (workspace_id, check_id, requirement_id, kind, outcome, severity, requirement_text, citation_url,
    citation_section, fact_id, explanation, missing, action, cause)
  select v_app.workspace_id, v_id, (e.f ->> 'requirement_id')::bigint, e.f ->> 'kind', e.f ->> 'outcome', e.f ->> 'severity',
         left(e.f ->> 'requirement_text', 20000), e.f ->> 'citation_url', left(e.f ->> 'citation_section', 300), (e.f ->> 'fact_id')::bigint,
         left(e.f ->> 'explanation', 2000), left(e.f ->> 'missing', 500), left(e.f ->> 'action', 500), e.f ->> 'cause'
  from jsonb_array_elements(coalesce(p -> 'findings', '[]')) with ordinality e (f, n)
  order by e.n;

  if not private.grant_stage_open(v_app.stage) then
    return v_id; -- an application that ended keeps its result: this check is history only
  end if;
  -- concurrent re-checks: only a newer reading becomes the result
  select k.checked_at into v_latest from public.grant_eligibility_checks k where k.id = v_app.latest_check_id;
  if v_latest is not null and v_latest >= v_at then
    return v_id;
  end if;
  v_stage := case when v_app.stage in ('discovered', 'eligibility_review', 'client_information_needed')
                  then case when v_new = 'needs_verification' then 'client_information_needed' else 'eligibility_review' end
                  else v_app.stage end;
  update public.grant_applications a set latest_check_id = v_id, eligibility_decision = v_new, stage = v_stage where a.id = v_app.id;
  if v_stage <> v_app.stage then
    insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_app.client_id, v_app.workspace_id, v_app.id, (p ->> 'checked_by')::uuid, v_app.stage, v_stage,
            'Eligibility check: ' || (v_words ->> v_new));
  end if;

  select * into v_ws from public.grant_workspaces w where w.id = v_app.workspace_id;
  v_link := '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id;
  -- the missing-information task (spec §9.4, T20-b): one open task per application, with no workspace data in it. An item is each hard
  -- finding not met (or with an action to take), once: by its missing item, else by its action for its rule.
  if v_new = 'needs_verification'
     and not exists (select 1 from public.tasks t where t.client_id = v_app.client_id and t.id = v_app.missing_task_id and t.done_at is null) then
    select count(distinct coalesce(f.missing, f.action || ':' || coalesce(f.requirement_id::text, f.kind))) into v_items
    from public.grant_eligibility_findings f
    where f.check_id = v_id and f.severity = 'hard' and (f.outcome <> 'met' or f.action is not null) and coalesce(f.missing, f.action) is not null;
    insert into public.tasks (client_id, contact_id, title, assignee_user_id, description)
    values (v_app.client_id, v_ws.primary_contact_id, 'Get missing grant information',
            coalesce((private.grant_workspace_audience(v_ws.id))[1], (p ->> 'checked_by')::uuid),
            case v_items when 0 then 'Open the application to see what is missing: '
                         when 1 then '1 item is missing. Open the application to see it: '
                         else v_items || ' items are missing. Open the application to see them: ' end || v_link)
    returning id into v_task;
    update public.grant_applications a set missing_task_id = v_task where a.id = v_app.id;
  end if;

  -- who is told (spec §9.6): a re-check that changed the decision, once per change
  if v_app.eligibility_decision is not null and v_app.eligibility_decision <> v_new and p ->> 'trigger' <> 'manual' then
    select k.name, o.title into v_company, v_title
    from public.companies k, public.grant_opportunities o
    where k.client_id = v_ws.client_id and k.id = v_ws.company_id and o.id = v_app.opportunity_id;
    perform private.grant_notify(v_app.client_id,
      coalesce(nullif(private.grant_workspace_audience(v_ws.id), '{}'), private.grant_admins(v_app.client_id)),
      left(v_company, 60) || ': ' || left(v_title, 120) || ' is now ' || (v_words ->> v_new) || ' (was '
        || (v_words ->> v_app.eligibility_decision) || '). What changed: '
        || left(coalesce(nullif(btrim(p ->> 'what_changed'), ''), 'the data the check uses'), 100) || '.',
      v_link, 'grant_application_decision:' || v_app.id || ':' || v_id);
  end if;
  return v_id;
end;
$$;
revoke execute on function public.grant_check_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_check_save(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- the need a rule or statement creates (item 3)

-- The one fact a rule of p_kind reads, as the engine's comparator for that kind reads it (comparators.ts): an eligibility rule that names a
-- fact key. A location names it by its basis (service_area, else the state; a basis the engine does not know names none). A kind that reads
-- several facts or words (who may apply, a size standard, a cost share), a rule staff judge by hand, and a kind the engine does not know name
-- none: never a guess. tests/unit/grants/twin-cases.test.ts proves each key with the engine (twin-cases.json rule_needs). No API role calls it.
create function private.grant_rule_need_key(p_kind text, p_rule jsonb) returns text
language sql immutable parallel safe set search_path = ''
as $f$
  select case p_kind
    when 'for_profit' then 'entity_type'
    when 'location' then case coalesce(p_rule ->> 'basis', 'state') when 'state' then 'state' when 'service_area' then 'service_area' end
    when 'naics' then 'naics'
    when 'max_employees' then 'employees'
    when 'min_years' then 'founded_on'
    when 'min_revenue' then 'annual_revenue'
    when 'max_revenue' then 'annual_revenue'
    when 'certification' then 'certifications'
    when 'registration' then 'registrations'
    when 'request_range' then 'desired_amount'
  end
$f$;
revoke execute on function private.grant_rule_need_key(text, jsonb) from public, anon, authenticated, service_role;

alter table public.grant_requirements add column needs_fact_key text, add column needs_doc_kind text,
  add constraint grant_requirements_needs_fact_key_check check (
    -- FACT_CATALOGUE (facts.ts)
    needs_fact_key in ('legal_name', 'entity_type', 'state', 'city', 'service_area', 'naics', 'founded_on', 'website', 'activities', 'annual_revenue', 'average_annual_receipts', 'employees', 'has_affiliates', 'affiliate_employees', 'affiliate_receipts', 'budget_capacity', 'matching_funds', 'financial_history', 'existing_funding', 'desired_amount', 'intended_use', 'project_summary', 'project_start', 'project_end', 'expected_outcomes', 'beneficiaries', 'impact', 'registrations', 'certifications', 'size_standard', 'past_grants', 'staff_experience', 'prior_outcomes', 'resources')),
  add constraint grant_requirements_needs_doc_kind_check check (
    -- GRANT_DOC_KINDS (documents.ts)
    needs_doc_kind in ('business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application', 'reviewer_feedback', 'award_notice', 'impact_report', 'support_letter', 'other')),
  add constraint grant_requirements_needs_one_check check (num_nonnulls(needs_fact_key, needs_doc_kind) <= 1);
alter table public.grant_profile_items add column needs_fact_key text, add column needs_doc_kind text,
  add constraint grant_profile_items_needs_fact_key_check check (
    -- FACT_CATALOGUE (facts.ts)
    needs_fact_key in ('legal_name', 'entity_type', 'state', 'city', 'service_area', 'naics', 'founded_on', 'website', 'activities', 'annual_revenue', 'average_annual_receipts', 'employees', 'has_affiliates', 'affiliate_employees', 'affiliate_receipts', 'budget_capacity', 'matching_funds', 'financial_history', 'existing_funding', 'desired_amount', 'intended_use', 'project_summary', 'project_start', 'project_end', 'expected_outcomes', 'beneficiaries', 'impact', 'registrations', 'certifications', 'size_standard', 'past_grants', 'staff_experience', 'prior_outcomes', 'resources')),
  add constraint grant_profile_items_needs_doc_kind_check check (
    -- GRANT_DOC_KINDS (documents.ts)
    needs_doc_kind in ('business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application', 'reviewer_feedback', 'award_notice', 'impact_report', 'support_letter', 'other')),
  add constraint grant_profile_items_needs_one_check check (num_nonnulls(needs_fact_key, needs_doc_kind) <= 1);

-- Code fills the need on every write, so no writer sets it by hand: a rule's from its kind (no eligibility rule names a document kind); a
-- statement's from its typed value, an eligibility statement's rule (claims.ts itemValue: { kind, rule }) or a submission rule's attachment kind.
create function private.grant_requirement_needs() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.needs_fact_key := private.grant_rule_need_key(new.kind, new.rule);
  new.needs_doc_kind := null;
  return new;
end;
$$;
revoke execute on function private.grant_requirement_needs() from public, anon, authenticated, service_role;
create trigger grant_requirements_needs before insert or update on public.grant_requirements
  for each row execute function private.grant_requirement_needs();

create function private.grant_profile_item_needs() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.needs_fact_key := case when new.part = 'eligibility' and jsonb_typeof(new.value) = 'object'
                             then private.grant_rule_need_key(new.value ->> 'kind', new.value -> 'rule') end;
  new.needs_doc_kind := case when new.part = 'submission_rule' and jsonb_typeof(new.value) = 'object' and new.value ->> 'kind' = 'attachment'
                             then new.value ->> 'doc_kind' end;
  return new;
end;
$$;
revoke execute on function private.grant_profile_item_needs() from public, anon, authenticated, service_role;
create trigger grant_profile_items_needs before insert or update on public.grant_profile_items
  for each row execute function private.grant_profile_item_needs();

-- the rows already stored (the triggers fill each one; nothing else changes)
update public.grant_requirements set needs_fact_key = null where private.grant_rule_need_key(kind, rule) is not null;
update public.grant_profile_items set needs_fact_key = null where part in ('eligibility', 'submission_rule') and value is not null;

-- As 20261115002200 (an unchanged body). Its body is bound when it is made, so it is made again to return the columns added above.
-- The profile's statements as one agency sees them: the worker's and that agency's own, without the ones it removed and without any whose
-- builds_on chain reaches a removed one. p_agency_id null is the caller's agency (one per account, SA1); a member naming another agency, or
-- the service role naming none, gets nothing; the worker names the application's agency. The agency filters are in the body, not left to
-- row-level security, so the service role (which bypasses it) gets the same answer. Security invoker with an SQL-standard body: names are
-- bound when it is made, so a member needs no usage on private.
create or replace function public.grant_profile_visible_items(p_profile_id bigint, p_agency_id bigint default null)
returns setof public.grant_profile_items
language sql stable security invoker set search_path = ''
begin atomic
  with recursive me as (
    -- agencies: a member reads only their own; the service role, any
    select a.id from public.agencies a
    where a.id = coalesce(p_agency_id, (select min(m.agency_id) from public.agency_members m where m.user_id = (select auth.uid())))
  ),
  prof as (
    select f.id, me.id as agency_id
    from public.grant_funder_profiles f cross join me
    where f.id = p_profile_id and (f.owner_agency_id is null or f.owner_agency_id = me.id)
      and (f.opportunity_id is null or exists (select 1 from public.grant_opportunities o
                                               where o.id = f.opportunity_id and (o.owner_agency_id is null or o.owner_agency_id = me.id)))
  ),
  hidden (id) as (
    select x.id from public.grant_profile_reviews r join prof on r.profile_id = prof.id and r.owner_agency_id = prof.agency_id
    cross join unnest(r.removed_item_ids) x (id)
    union
    select i.id from public.grant_profile_items i join hidden h on h.id = any (i.builds_on) where i.profile_id = p_profile_id
  )
  select i.* from public.grant_profile_items i join prof on prof.id = i.profile_id
  where (i.owner_agency_id is null or i.owner_agency_id = prof.agency_id)
    and not exists (select 1 from hidden h where h.id = i.id)
  order by i.position, i.id;
end;
revoke execute on function public.grant_profile_visible_items(bigint, bigint) from public, anon;
grant execute on function public.grant_profile_visible_items(bigint, bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- the twins (items 3, 4 and 9)

-- needDiffers (check-brief.ts) in SQL: whether a missing-evidence claim (its fact key, its document kind) names another need than a row whose
-- stored need is p_row_key or p_row_doc. Only a stored need is compared, and only with a claim that names a key or a kind; a document kind a
-- fact shows is that fact's need. No API role calls it.
create function private.grant_need_differs(p_claim_key text, p_claim_doc text, p_row_key text, p_row_doc text) returns boolean
language sql immutable parallel safe set search_path = ''
as $f$
  select case
    when (p_row_key is null and p_row_doc is null) or (p_claim_key is null and p_claim_doc is null) then false
    when p_claim_key is not null then not (p_claim_key is not distinct from p_row_key or p_claim_key is not distinct from s.fact_of_row_doc)
    else not (p_claim_doc is not distinct from p_row_doc or (p_row_key is not null and s.fact_of_claim_doc is not distinct from p_row_key))
  end
  -- SHOWN_BY_FACT (strategy-state.ts)
  from (select '{"registration": "registrations"}'::jsonb ->> p_row_doc as fact_of_row_doc,
               '{"registration": "registrations"}'::jsonb ->> p_claim_doc as fact_of_claim_doc) s
$f$;
revoke execute on function private.grant_need_differs(text, text, text, text) from public, anon, authenticated, service_role;

-- heldEvidence (check-brief.ts) in SQL: a request for evidence already given, as far as the claim's fields name it: a usable fact's key, a
-- document of its kind in hand, a registration its confirmed fact shows (SHOWN_BY_FACT), or words that are exactly a usable fact's name
-- (trimmed, one trailing full stop and case aside; the names are FACT_CATALOGUE's labels). Returns the reason, or null. No API role calls it.
create function private.grant_evidence_held(p_key text, p_doc text, p_other text, p_usable_keys text[], p_held_kinds text[]) returns text
language sql immutable parallel safe set search_path = ''
as $f$
  select case
    when p_key = any (p_usable_keys) then 'fact_already_usable'
    when p_doc = any (p_held_kinds) then 'document_already_held'
    -- SHOWN_BY_FACT (strategy-state.ts)
    when '{"registration": "registrations"}'::jsonb ->> p_doc = any (p_usable_keys)
      -- FACT_LABELS (facts.ts)
      or '{"legal name": "legal_name", "type of organization": "entity_type", "state": "state", "city": "city", "service area": "service_area", "naics code": "naics", "founded on": "founded_on", "website": "website", "what the organization does": "activities", "annual revenue": "annual_revenue", "average annual receipts": "average_annual_receipts", "employees": "employees", "has affiliates": "has_affiliates", "affiliates'' employees": "affiliate_employees", "affiliates'' receipts": "affiliate_receipts", "budget capacity": "budget_capacity", "matching funds available": "matching_funds", "financial history": "financial_history", "existing funding": "existing_funding", "amount wanted": "desired_amount", "intended use of the funds": "intended_use", "project summary": "project_summary", "project start": "project_start", "project end": "project_end", "expected outcomes": "expected_outcomes", "who benefits": "beneficiaries", "impact": "impact", "registrations": "registrations", "certifications": "certifications", "sba size standard": "size_standard", "past grants": "past_grants", "staff experience": "staff_experience", "prior outcomes": "prior_outcomes", "resources": "resources"}'::jsonb
         ->> lower(regexp_replace(regexp_replace(p_other, '^\s+|\s+$', '', 'g'), '\.$', '')) = any (p_usable_keys)
      then 'fact_already_usable'
  end
$f$;
revoke execute on function private.grant_evidence_held(text, text, text, text[], text[]) from public, anon, authenticated, service_role;

-- knownFacts (src/lib/grants/evidence.ts) in SQL, the newest-fact rule (rulings T31-a, T42b-b): of p_facts (grant_facts rows as jsonb), each
-- key's newest confirmed fact on or before p_today, not replaced by an edit, kept only while its document was not disposed of; their ids,
-- in order. shortcut: no value schema is read here (buildProfile leaves out a key whose newest confirmed value its schema refuses); every
-- writer checks the value against its key first, so that row only comes from a hand edit of the table.
create function private.grant_known_fact_ids(p_facts jsonb, p_today date) returns bigint[]
language sql stable parallel safe set search_path = ''
as $f$
  with f as (select r from jsonb_populate_recordset(null::public.grant_facts, coalesce(p_facts, '[]'::jsonb)) r),
  newest as (
    select distinct on ((f.r).field_key) (f.r).id, private.grant_fact_evidence_gone(f.r) as gone
    from f
    where (f.r).state = 'confirmed' and (f.r).field_key is not null and ((f.r).valid_until is null or (f.r).valid_until >= p_today)
      and not exists (select 1 from f n where (n.r).supersedes_id = (f.r).id)
    order by (f.r).field_key, (f.r).created_at desc, (f.r).id desc)
  select coalesce(array_agg(newest.id order by newest.id), '{}') from newest where not newest.gone
$f$;
revoke execute on function private.grant_known_fact_ids(jsonb, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the label rules (items 3, 4, 8 and 9)

-- As 20261115004220; new (Task 42d):
--  * a verified fact that cites a fact of a key cites that key's newest fact (private.grant_known_fact_ids; task-42c-review.md Minor 8,
--    ruling T42b-b), or it is refused (fact_not_usable), as briefFacts keeps only that fact for a model's claim;
--  * a staff missing-evidence claim asking for evidence already given is refused, for heldEvidence's reason (private.grant_evidence_held over
--    the newest-fact keys and the documents in hand as documentInHand reads them: stored, read or reviewer comments, on or before their last
--    day; ruling T42c-b). A code claim and a model claim are checkBrief's, which holds a model's to it before the save;
--  * a missing-evidence claim naming a fact key or a document kind that a cited rule or statement does not create (its stored need differs,
--    private.grant_need_differs) is refused (cause_need_differs; eval gap 6, ruling T42c-a). An untyped cause, and a need in words, stand;
--  * a code pattern is held to the award numbers in p_claim's award_numbers when the save passes them (the numbers its build read, Minor 5),
--    else to grant_award_pattern_numbers now.
-- From 20261115004220 (Task 42c, Gate 3C M-1 and M-2, eval gaps 1 and 4; ruling G3C-d): a code pattern over award records cites exactly the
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
  v_known bigint[];
  v_held text;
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
    -- Task 42d (Minor 8; ruling T42b-b): and a fact of a key is that key's newest fact, never an older value of it
    if exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
               where r ->> 'kind' = 'fact' and f.field_key is not null) then
      v_known := private.grant_known_fact_ids(
        (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.grant_facts f where f.workspace_id = v_brief.workspace_id), current_date);
      if exists (select 1 from jsonb_array_elements(v_refs) r join public.grant_facts f on f.id = (r ->> 'fact_id')::bigint
                 where r ->> 'kind' = 'fact' and f.field_key is not null and not (f.id = any (v_known))) then
        return 'fact_not_usable';
      end if;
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
    -- research's patterns), and computed is the value grant_pattern_value gives over grant_award_pattern_numbers for its kind and filters.
    -- Task 42d (Minor 5): over the numbers the build read, when the save passes them (grant_brief_save marks the brief stale if they changed)
    v_awards := array(select (r ->> 'award_id')::bigint from jsonb_array_elements(v_refs) r where r ->> 'kind' = 'award');
    v_numbers := coalesce(nullif(p_claim -> 'award_numbers', 'null'::jsonb), public.grant_award_pattern_numbers(v_brief.opportunity_id));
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
    -- Task 42d (ruling T42c-b): a person's request for evidence already given (heldEvidence's twin), the facts read by the newest-fact rule
    -- and the documents in hand as documentInHand reads them
    if p_claim ->> 'origin' = 'staff' then
      v_known := private.grant_known_fact_ids(
        (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.grant_facts f where f.workspace_id = v_brief.workspace_id), current_date);
      v_held := private.grant_evidence_held(p_claim ->> 'needed_fact_key', p_claim ->> 'needed_doc_kind', p_claim ->> 'needed_other',
        array(select f.field_key from public.grant_facts f where f.id = any (v_known)),
        array(select distinct d.kind from public.grant_documents d join public.vault_documents v on v.id = d.vault_document_id
              where d.workspace_id = v_brief.workspace_id and v.status = 'stored' and (d.kind = 'reviewer_feedback' or d.text_status = 'read')
                and (d.valid_until is null or d.valid_until >= current_date)));
      if v_held is not null then
        return v_held;
      end if;
    end if;
    -- what creates the need; a fact (the disposed-document claim) or a finding (an unknown one) only for code's
    if not exists (select 1 from jsonb_array_elements(v_refs) r
                   where r ->> 'kind' in ('requirement', 'profile_item', 'section')
                      or (p_claim ->> 'origin' = 'code' and r ->> 'kind' in ('fact', 'finding'))) then
      return 'missing_cause';
    end if;
    -- Task 42d (eval gap 6, ruling T42c-a): a cited rule or statement whose stored need is another (needDiffers' twin)
    if exists (select 1 from jsonb_array_elements(v_refs) r
               left join public.grant_requirements q on r ->> 'kind' = 'requirement' and q.id = (r ->> 'requirement_id')::bigint
               left join public.grant_profile_items i on r ->> 'kind' = 'profile_item' and i.id = (r ->> 'profile_item_id')::bigint
               where r ->> 'kind' in ('requirement', 'profile_item')
                 and private.grant_need_differs(p_claim ->> 'needed_fact_key', p_claim ->> 'needed_doc_kind',
                                                coalesce(q.needs_fact_key, i.needs_fact_key), coalesce(q.needs_doc_kind, i.needs_doc_kind))) then
      return 'cause_need_differs';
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

-- ---------------------------------------------------------------- the save keeps paid work (item 8)

-- As 20261115002900; new (Task 42d, task-42c-review.md Minor 5): p may carry award_numbers, what grant_award_pattern_numbers gave when the
-- build read its inputs. Each claim is checked with them (grant_claim_valid holds a code pattern to the records the build read), so an award
-- sync during the last paid call never refuses the save; once saved, the brief is marked stale when the grant's linked records changed since
-- ("The award records linked to this grant changed while this brief was built."), and is built again before it is approved. Changed means a
-- part the patterns are computed from (the records, their count and cap, the listings, the fiscal years, the numbers of each kind), never
-- as_of, the time the listings were last read, which the worker's numbers do not carry (patterns.ts Answer). From 2900:
-- The brief's claims and references, written once, and the brief made ready (spec §10.2). p: claims (each { key, section, claim_type, text,
-- origin (code or model), confidence, computed, needed_fact_key, needed_doc_kind, needed_other, needs, refs }; a claim's position is its
-- order within its section; a ref is { kind, id, quote, char_start, char_end }, and a claim reference's id is the key of another claim of this
-- save), section_notes ({ <section>: no_supported_claims | all_claims_dropped | inputs_missing } for each of the twelve sections with no
-- claim), dropped, recommendation_proposed, recommendation_cap (required), facts_used, awards_used, missing_keys, professional_points,
-- prompt_version, schema_version, research_run_id. Every claim goes through private.grant_claim_valid: one that does not fit its label
-- refuses the whole save (23514, the reason in the message). Refused too: a brief that is not building (22023), a malformed p or a section
-- with claims and a note, or neither (22023), a promise or odds in our own words (GR044), and the tables' checks (23514). The drafts are
-- cleared; an older ready or stale brief of the application is superseded; the requester is told "The strategy brief for <grant> is ready",
-- with the count of removed statements.
create or replace function public.grant_brief_save(p_brief_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_claims jsonb := coalesce(p -> 'claims', '[]');
  v_notes jsonb := coalesce(p -> 'section_notes', '{}');
  v_ids jsonb;
  v_bad text;
  v_numbers jsonb := nullif(p -> 'award_numbers', 'null'::jsonb);
  v_live jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'claims', 'section_notes', 'dropped', 'recommendation_proposed', 'recommendation_cap', 'facts_used', 'awards_used', 'missing_keys',
       'professional_points', 'prompt_version', 'schema_version', 'research_run_id', 'award_numbers'))
     or jsonb_typeof(coalesce(v_numbers, '{}')) <> 'object'
     or jsonb_typeof(v_claims) <> 'array' or jsonb_typeof(v_notes) <> 'object'
     or jsonb_typeof(p -> 'dropped') is distinct from 'number' or p ->> 'recommendation_cap' is null
     or jsonb_typeof(coalesce(p -> 'facts_used', '[]')) <> 'array' or jsonb_typeof(coalesce(p -> 'awards_used', '[]')) <> 'array'
     or exists (select 1 from unnest(array['missing_keys', 'professional_points']) k
                where jsonb_typeof(coalesce(p -> k, '[]')) <> 'array'
                   or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p -> k) = 'array' then p -> k else '[]' end) x
                              where jsonb_typeof(x) <> 'string'))
     or exists (select 1 from jsonb_array_elements(v_claims) e
                where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'key') is distinct from 'string'
                   or coalesce(e ->> 'origin', '') not in ('code', 'model') or jsonb_typeof(coalesce(e -> 'refs', '[]')) <> 'array'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(e) = 'object' then e else '{}' end) k where k not in (
                        'key', 'section', 'claim_type', 'text', 'origin', 'confidence', 'computed', 'needed_fact_key', 'needed_doc_kind', 'needed_other',
                        'needs', 'refs')))
     or (select count(*) <> count(distinct e ->> 'key') from jsonb_array_elements(v_claims) e)
     or exists (select 1 from jsonb_array_elements(v_claims) e
                cross join jsonb_array_elements(case when jsonb_typeof(e -> 'refs') = 'array' then e -> 'refs' else '[]' end) r
                where jsonb_typeof(r) <> 'object'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(r) = 'object' then r else '{}' end) k
                              where k not in ('kind', 'id', 'quote', 'char_start', 'char_end'))
                   or jsonb_typeof(r -> 'id') is distinct from case when r ->> 'kind' = 'claim' then 'string' else 'number' end
                   or (r ->> 'kind' = 'claim' and (r ->> 'id' = e ->> 'key'
                                                   or not exists (select 1 from jsonb_array_elements(v_claims) o where o ->> 'key' = r ->> 'id'))))
     -- each of the twelve sections has claims or a note saying why it has none, never both
     or exists (select 1 from jsonb_each(v_notes) n
                -- BRIEF_SECTIONS (claims.ts)
                where n.key not in ('eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation')
                   or coalesce(n.value #>> '{}', '') not in ('no_supported_claims', 'all_claims_dropped', 'inputs_missing') or jsonb_typeof(n.value) <> 'string'
                   or exists (select 1 from jsonb_array_elements(v_claims) e where e ->> 'section' = n.key))
     or (select count(distinct e ->> 'section') from jsonb_array_elements(v_claims) e) + (select count(*) from jsonb_object_keys(v_notes)) <> 12 then
    raise exception 'A brief saves its claims with their sources, a reason for each section with none, and its dropped count and cap.'
      using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_claims) e where private.grant_banned_words(e ->> 'text') or private.grant_banned_words(e ->> 'needed_other'))
     or private.grant_banned_words(v_notes::text) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;

  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built is saved, once.' using errcode = '22023';
  end if;

  -- each claim takes its id first, so a claim reference is written with the id of the key it names
  v_ids := (select coalesce(jsonb_object_agg(s.k, nextval(pg_get_serial_sequence('public.grant_brief_claims', 'id'))), '{}')
            from (select e ->> 'key' as k from jsonb_array_elements(v_claims) with ordinality x (e, o) order by o) s);
  insert into public.grant_brief_claims (id, client_id, workspace_id, brief_id, section, position, claim_type, text, origin, confidence, computed,
                                         needed_fact_key, needed_doc_kind, needed_other, needs)
  overriding system value
  select (v_ids ->> (x.e ->> 'key'))::bigint, v_brief.client_id, v_brief.workspace_id, v_brief.id, x.e ->> 'section',
         (row_number() over (partition by x.e ->> 'section' order by x.o) - 1)::int, x.e ->> 'claim_type', x.e ->> 'text', x.e ->> 'origin',
         x.e ->> 'confidence', nullif(x.e -> 'computed', 'null'::jsonb), x.e ->> 'needed_fact_key', x.e ->> 'needed_doc_kind', x.e ->> 'needed_other',
         coalesce(x.e ->> 'needs', 'none')
  from jsonb_array_elements(v_claims) with ordinality x (e, o);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id,
                                             award_id, section_id, ref_claim_id, quote, char_start, char_end)
  select v_brief.client_id, v_brief.workspace_id, v_brief.id, (v_ids ->> (x.e ->> 'key'))::bigint, r ->> 'kind',
         case when r ->> 'kind' = 'fact' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'finding' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'requirement' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'profile_item' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'award' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'section' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'claim' then (v_ids ->> (r ->> 'id'))::bigint end, r ->> 'quote', (r ->> 'char_start')::int, (r ->> 'char_end')::int
  from jsonb_array_elements(v_claims) with ordinality x (e, o)
  cross join jsonb_array_elements(coalesce(x.e -> 'refs', '[]')) r;

  -- the first stored claim that does not fit its label, as the brief's agency reads the research; Task 42d: with the numbers the build read
  select x.reason into v_bad
  from (select c.id, private.grant_claim_valid(to_jsonb(c) || jsonb_build_object('award_numbers', v_numbers),
                 coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from public.grant_brief_claim_refs r where r.claim_id = c.id), '[]'),
                 (select k.agency_id from public.clients k where k.id = v_brief.client_id)) as reason
        from public.grant_brief_claims c where c.brief_id = v_brief.id) x
  where x.reason is not null
  order by x.id
  limit 1;
  if v_bad is not null then
    raise exception 'A statement''s sources do not fit its label (%).', v_bad using errcode = '23514';
  end if;

  update public.grant_strategy_briefs b
  set status = 'ready', built_at = now(), section_notes = v_notes, dropped = (p ->> 'dropped')::int,
      recommendation_proposed = p ->> 'recommendation_proposed', recommendation_cap = p ->> 'recommendation_cap',
      facts_used = coalesce(p -> 'facts_used', '[]'), awards_used = coalesce(p -> 'awards_used', '[]'),
      missing_keys = array(select jsonb_array_elements_text(coalesce(p -> 'missing_keys', '[]'))),
      professional_points = coalesce(p -> 'professional_points', '[]'), prompt_version = p ->> 'prompt_version',
      schema_version = p ->> 'schema_version', research_run_id = (p ->> 'research_run_id')::bigint, draft_claims = '{}'
  where b.id = v_brief.id
  returning b.* into v_brief;
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = v_brief.application_id and b.id <> v_brief.id and b.status in ('ready', 'stale');
  perform private.grant_brief_ready_notify(v_brief, v_brief.requested_by);
  -- Task 42d (Minor 5): the paid work is kept, and the brief says it is out of date when the linked records changed while it was built
  v_live := case when v_numbers is not null then public.grant_award_pattern_numbers(v_brief.opportunity_id) end;
  if exists (select 1 from unnest(array['award_ids', 'm', 'capped', 'listings', 'fiscal_years', 'kinds']) k
             where v_numbers is not null and v_numbers -> k is distinct from v_live -> k) then
    perform private.grant_briefs_stale(array[v_brief.id], 'The award records linked to this grant changed while this brief was built.',
                                       'grant_brief_awards:' || v_brief.id);
  end if;
end;
$$;
revoke execute on function public.grant_brief_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_brief_save(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- a sign-off never accepts the agency's own work (item 2)

-- As 20261115003300; new (Task 42d, ruling T42b-a (5)): evidence:<claim_id> for a claim of the agency's own work (needs agency) is refused
-- (22023, "This item is your agency's own work..."): that sign-off records that the client gave the evidence. From 3300:
-- Records a sign-off on the application's current brief (its newest ready or approved one; spec §13.2 steps 8 and 9). p: application_id,
-- step_key, kind, person_name, person_role, note, points_acknowledged. A client's confirmation (client_confirmed) is for objectives, budget
-- or evidence:<claim_id>, a live missing-evidence claim of that brief the client accepted (ruling P3-12); the professional step takes
-- professional_reviewed or professional_waived, acknowledging points the brief lists. Any member who reaches the workspace; a waiver only an
-- owner or admin, and only acknowledging every point. 22023 for a malformed p, a step and kind that do not go together, a point the brief does
-- not list, no built brief or a claim of another brief; 42501 for an application the caller does not reach; GR040 for no person, no role, a
-- note under 10 or over 1,000 characters, a staff waiver or one that leaves a point out; GR044 for a promise or odds in the note; CR020 for an
-- ID or card number. Queues the application's recheck (one waits at a time) and clears the assessment shown until it runs, so readiness
-- counts it (carry 1). Audited. Returns its id.
create or replace function public.grant_signoff_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_brief public.grant_strategy_briefs;
  v_step text := p ->> 'step_key';
  v_kind text := p ->> 'kind';
  v_points jsonb := coalesce(p -> 'points_acknowledged', '[]');
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'application_id', 'step_key', 'kind', 'person_name', 'person_role', 'note', 'points_acknowledged'))
     or jsonb_typeof(p -> 'application_id') is distinct from 'number' or jsonb_typeof(v_points) <> 'array' then
    raise exception 'A sign-off names its application, its step, its kind, who confirmed it and how.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_points) x where jsonb_typeof(x) <> 'string')
     or (select count(*) <> count(distinct x) from jsonb_array_elements_text(v_points) x)
     -- in parentheses: PL/pgSQL ends an IF's condition at the first THEN outside them
     or not (case when v_step = 'professional' then coalesce(v_kind in ('professional_reviewed', 'professional_waived'), false)
                  else coalesce(v_step in ('objectives', 'budget') or v_step ~ '^evidence:[1-9][0-9]{0,17}$', false)
                       and v_kind is not distinct from 'client_confirmed' and jsonb_array_length(v_points) = 0 end) then
    raise exception 'This step does not take this kind of sign-off.' using errcode = '22023';
  end if;
  select a.* into v_app from public.grant_applications a
  where a.id = (p ->> 'application_id')::bigint and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.application_id = v_app.id and b.status in ('ready', 'approved') order by b.version desc limit 1;
  if not found then
    raise exception 'Sign-offs are recorded on a built strategy brief.' using errcode = '22023';
  end if;
  if v_step like 'evidence:%' and not exists (
       select 1 from public.grant_brief_claims c
       where c.id = substr(v_step, 10)::bigint and c.brief_id = v_brief.id and c.claim_type = 'missing_evidence' and c.removed_at is null) then
    raise exception 'An accepted item is a missing-evidence statement of this application''s brief.' using errcode = '22023';
  end if;
  -- Task 42d (ruling T42b-a (5)): the client never accepts the agency's own work; its link on the Strategy page is where the agency does it
  if v_step like 'evidence:%' and exists (select 1 from public.grant_brief_claims c where c.id = substr(v_step, 10)::bigint and c.needs = 'agency') then
    raise exception 'This item is your agency''s own work, not evidence the client gives. Open the link beside it to do it.' using errcode = '22023';
  end if;
  if not v_points <@ v_brief.professional_points then
    raise exception 'A review acknowledges only the points the brief lists.' using errcode = '22023';
  end if;
  if coalesce(char_length(btrim(p ->> 'person_name')), 0) not between 1 and 200 or coalesce(char_length(btrim(p ->> 'person_role')), 0) not between 1 and 200
     or coalesce(char_length(btrim(p ->> 'note')), 0) not between 10 and 1000 then
    raise exception 'Record who confirmed this, and how, before going on.' using errcode = 'GR040';
  end if;
  if private.grant_banned_words(p ->> 'note') then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  -- spec §4.7: only an owner or admin waives the review, and only against every listed point
  if v_kind = 'professional_waived' and (not private.is_client_admin(v_app.client_id) or not v_points @> v_brief.professional_points) then
    raise exception 'Record who confirmed this, and how, before going on.' using errcode = 'GR040';
  end if;

  insert into public.grant_step_signoffs (client_id, workspace_id, application_id, step_key, kind, person_name, person_role, note, points_acknowledged,
                                          recorded_by)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_step, v_kind, btrim(p ->> 'person_name'), btrim(p ->> 'person_role'), btrim(p ->> 'note'),
          v_points, v_me)
  returning id into v_id;
  if private.grant_recheck_enqueue(v_app.id, v_app.client_id, 'review_approved') is not null then
    update public.grant_applications a set latest_assessment_id = null where a.id = v_app.id and a.latest_assessment_id is not null;
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_signoff.add',
    'grant_step_signoff', v_id::text, null,
    jsonb_build_object('application_id', v_app.id, 'brief_id', v_brief.id, 'step_key', v_step, 'kind', v_kind, 'points_acknowledged', v_points), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_signoff_add(jsonb) from public, anon, service_role;
grant execute on function public.grant_signoff_add(jsonb) to authenticated;
