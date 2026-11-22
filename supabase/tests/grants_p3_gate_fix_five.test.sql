begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(19);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 42d, part 5 (task-42d-brief.md items 1 to 4, 8 and 9; 20261115004230_grants_gate_fix_five.sql):
--  * item 1: grant_check_save stores each finding's cause (the engine's NvReason), checked against the known values and only on an unknown one;
--  * item 3: code stores the need a rule or statement creates where its kind says it, and grant_claim_valid refuses a missing-evidence claim
--    naming another (cause_need_differs); an untyped cause and a need in words stand;
--  * item 4: a staff claim asking for evidence already given is refused, by the newest-fact keys and the documents in hand;
--  * item 9: a verified fact cites only its key's newest fact;
--  * item 8: grant_brief_save holds the patterns to the numbers the build read, saves, and marks the brief stale when the links changed since;
--  * item 2: grant_signoff_add refuses the client's acceptance of the agency's own work.
-- The pure twins (grant_rule_need_key, grant_need_differs, grant_evidence_held, grant_known_fact_ids) answer the shared case table in
-- grants_p3_twin_cases.test.sql. Fixtures (superuser; rolled back): agency A (AS staff on the workspace) with its funding client FA, one
-- workspace W and its facts and documents; one live grant g-five with four linked award records, its rules and approved research; an
-- application at strategy_in_progress, its ready brief (version 1) and a building one (version 2).

insert into auth.users (id) values ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role) select id, '55555555-5555-5555-5555-555555555555', 'staff' from agencies;
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients;
insert into companies (client_id, name) select id, 'K1' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '55555555-5555-5555-5555-555555555555' from grant_workspaces;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, assistance_listings)
  values ('grants_gov', 'g-five', 'live', 'https://api.grants.gov', 'Grant g-five', 'https://grants.gov/search-results-detail/g-five', 'posted', 'h-five', '{10.351}');
insert into grant_awards (source_id, recipient_name, recipient_state, recipient_classes, amount_obligated_cents, fiscal_year, assistance_listings, official_url,
                          retrieved_from, data_origin, content_hash)
  select 'g-five-' || i, 'Recipient ' || i, 'KS', case when i < 4 then '{small_business}' else '{nonprofit}' end::text[], 1000000 * i, 2025, '{10.351}',
         'https://www.usaspending.gov/award/g-five-' || i, 'https://api.usaspending.gov', 'live', 'x'
  from generate_series(1, 5) i;
insert into grant_award_links (award_id, opportunity_id, match_level)
  select a.id, o.id, 'program' from grant_awards a, grant_opportunities o where a.source_id in ('g-five-1', 'g-five-2', 'g-five-3', 'g-five-4') and o.source_id = 'g-five';
create function pg_temp.grant_id() returns bigint language sql as $$ select id from public.grant_opportunities where source_id = 'g-five' $$;
create function pg_temp.ws() returns bigint language sql as $$ select id from public.grant_workspaces $$;

-- W's facts: employees twice (the newer is the key's), founded_on whose newer fact lost its document, registrations and the amount wanted
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select w.client_id, w.company_id, 'grant_evidence', v.f, 'application/pdf', 10, 'stored', 'staff', w.client_id || '/' || gen_random_uuid()
  from grant_workspaces w cross join (values ('charter-1.pdf'), ('plan-1.pdf'), ('letter-1.pdf')) v (f);
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, text_status)
  select d.client_id, d.company_id, pg_temp.ws(), d.id, case d.file_name when 'plan-1.pdf' then 'business_plan' when 'letter-1.pdf' then 'support_letter' else 'other' end,
         case d.file_name when 'letter-1.pdf' then 'pending' else 'read' end
  from vault_documents d where d.file_name in ('charter-1.pdf', 'plan-1.pdf', 'letter-1.pdf');
select set_config('app.grant_disposing', 'on', true);
update vault_documents set status = 'disposed', disposed_at = now() where file_name = 'charter-1.pdf';
select set_config('app.grant_disposing', '', true);
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by, confirmed_at, confirm_note, created_at)
  select w.client_id, w.id, v.k, v.claim, v.value::jsonb, v.src, case when v.src = 'document' then (select id from vault_documents where file_name = 'charter-1.pdf') end,
         case when v.src = 'document' then 'page 1' end, case when v.src = 'document' then '[document disposed]' end, 'confirmed',
         '55555555-5555-5555-5555-555555555555', now(), 'Seen on the filing', v.at::timestamptz
  from grant_workspaces w cross join (values
    ('employees', 'The customer has 11 employees.', '{"count": 11, "basis": "employees"}', 'staff_entry', '2026-11-01'),
    ('employees', 'The customer has 12 employees.', '{"count": 12, "basis": "employees"}', 'staff_entry', '2026-11-05'),
    ('founded_on', 'Founded on June 15, 2009.', '"2009-06-15"', 'staff_entry', '2026-11-01'),
    ('founded_on', 'Founded on June 15, 2010.', '"2010-06-15"', 'document', '2026-11-05'),
    ('registrations', 'Active in SAM.gov.', '{"sam_gov": {"yes": true, "expires_on": null}}', 'staff_entry', '2026-11-01'),
    ('desired_amount', 'The customer asks for $40,000.', '4000000', 'staff_entry', '2026-11-01')) v (k, claim, value, src, at);
create function pg_temp.fact(p_claim text) returns bigint language sql as $$ select id from public.grant_facts where claim = p_claim $$;

-- g-five's rules (approved for this version) and its approved research: an attachment and a page limit
insert into grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, origin, review_state, approved_hash)
  select pg_temp.grant_id(), a.id, v.kind, v.rule::jsonb, v.t, 'https://grants.gov/g-five', 'Section 3', 'staff', 'approved', 'h-five'
  from agencies a cross join (values ('max_employees', '{"max": 50}', 'Needs at most 50 employees'),
                                     ('location', '{"states": ["KS"], "basis": "service_area"}', 'Needs to serve Kansas'),
                                     ('cost_share', '{"required": true}', 'Cost sharing is required'),
                                     ('other', '{}', 'The project must be in a rural area')) v (kind, rule, t);
create function pg_temp.req(p_text text) returns bigint language sql as $$ select id from public.grant_requirements where requirement_text = p_text $$;
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', pg_temp.grant_id(), 'nofo', 'Five NOFO', 'https://grants.gov/g-five/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://grants.gov';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select i.id, repeat('d', 64), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items i where i.title = 'Five NOFO';
create function pg_temp.version() returns bigint language sql as $$ select v.id from public.grant_knowledge_versions v join public.grant_knowledge_items i on i.id = v.item_id where i.title = 'Five NOFO' $$;
create temp table nofo as select 'Attach a letter of support from the county. The narrative may run to 10 pages. The applicant must have been in business for 3 years. Describe the project in plain words.'::text as body;
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Program rules', 0, char_length(n.body), encode(sha256(convert_to(n.body, 'UTF8')), 'hex'), n.body from grant_knowledge_versions v, nofo n where v.id = pg_temp.version();
select set_config('app.grants_seed', 'on', true);
insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  values (pg_temp.grant_id(), 1, 'ready', repeat('a', 64), array[pg_temp.version()], 'live');
select set_config('app.grants_seed', '', true);
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, value, section_id, quote, char_start, char_end, page)
  select p.id, v.pos, 'extract', v.part, 'official_requirement', v.t, v.value::jsonb, s.id, v.t, strpos(n.body, v.t) - 1, strpos(n.body, v.t) - 1 + char_length(v.t), 1
  from grant_funder_profiles p join grant_knowledge_sections s on s.version_id = pg_temp.version() cross join nofo n cross join (values
    (0, 'submission_rule', 'Attach a letter of support from the county.', '{"kind": "attachment", "number": null, "unit": null, "name": "Letter of support", "doc_kind": "support_letter"}'),
    (1, 'submission_rule', 'The narrative may run to 10 pages.', '{"kind": "page_limit", "number": 10, "unit": "pages", "name": null, "doc_kind": null}'),
    (2, 'eligibility', 'The applicant must have been in business for 3 years.', '{"kind": "min_years", "rule": {"years": 3}}'),
    (3, 'application_instruction', 'Describe the project in plain words.', null)) v (pos, part, t, value)
  where p.opportunity_id = pg_temp.grant_id();
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, removed_item_ids, licence_checked, reviewed_at, approved_at)
  select a.id, p.id, p.inputs_hash, '{}', true, now(), now() from agencies a, grant_funder_profiles p where p.opportunity_id = pg_temp.grant_id();
create function pg_temp.item(p_pos int) returns bigint language sql as $$
  select i.id from public.grant_profile_items i join public.grant_funder_profiles p on p.id = i.profile_id where p.opportunity_id = pg_temp.grant_id() and i.position = p_pos $$;

insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, pg_temp.grant_id(), 'strategy_in_progress', 'needs_verification' from grant_workspaces w;
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'ready', repeat('b', 64), now(), 'investigate' from grant_applications a;
create function pg_temp.brief(p_version int) returns bigint language sql as $$ select id from public.grant_strategy_briefs where version = p_version $$;
create function pg_temp.agency() returns bigint language sql as $$ select id from public.agencies $$;
-- a claim of brief 1 checked as grant_claim_valid reads it
create function pg_temp.valid(p_claim jsonb, p_refs jsonb) returns text language sql as $$
  select private.grant_claim_valid(jsonb_build_object('brief_id', pg_temp.brief(1), 'computed', null) || p_claim, p_refs, pg_temp.agency()) $$;
create function pg_temp.missing(p_origin text, p_need jsonb, p_refs jsonb) returns text language sql as $$
  select pg_temp.valid(jsonb_build_object('claim_type', 'missing_evidence', 'origin', p_origin, 'text', 'Ask the customer for it.', 'needed_fact_key', null,
                                          'needed_doc_kind', null, 'needed_other', null) || p_need, p_refs) $$;
create function pg_temp.rule_ref(p_text text) returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('kind', 'requirement', 'requirement_id', pg_temp.req(p_text))) $$;
create function pg_temp.item_ref(p_pos int) returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('kind', 'profile_item', 'profile_item_id', pg_temp.item(p_pos))) $$;

-- ---------------------------------------------------------------- item 1: the finding's cause

create function pg_temp.check_p(p_findings jsonb) returns jsonb language sql as $$
  select jsonb_build_object('decision', 'needs_verification', 'reasons', '["text_unresolved", "missing_facts"]'::jsonb, 'opportunity_status', 'open',
    'readiness', 'on_track', 'days_left', 100, 'requirement_review_id', null, 'opportunity_hash', 'h-five', 'engine_version', 'grants-eligibility-1',
    'trigger', 'manual', 'checked_by', null, 'checked_at', now(), 'facts_used', '[]'::jsonb, 'findings', p_findings) $$;
create function pg_temp.finding(p_outcome text, p_missing text, p_cause text) returns jsonb language sql as $$
  select jsonb_build_object('requirement_id', null, 'kind', 'applicant_type', 'outcome', p_outcome, 'severity', 'hard', 'requirement_text', 'Who may apply',
    'citation_url', 'https://grants.gov/g-five', 'citation_section', 'Eligible applicants', 'fact_id', null, 'explanation', 'No approved rule says who may apply',
    'missing', p_missing, 'action', 'Add a rule saying who may apply', 'cause', p_cause) $$;
create temp table saved as select grant_check_save((select id from grant_applications),
  pg_temp.check_p(jsonb_build_array(pg_temp.finding('unknown', 'Who may apply is not recorded', 'text_unresolved'),
                                    pg_temp.finding('unknown', 'Employees', 'missing_facts'), pg_temp.finding('met', null, null)))) as id;
select is(array(select f.cause from grant_eligibility_findings f where f.check_id = (select id from saved) order by f.id),
  array['text_unresolved', 'missing_facts', null], 'item 1: grant_check_save stores each finding''s cause as runCheck gives it, none on a decided one');
select throws_ok(format($$select grant_check_save(%s, %L)$$, (select id from grant_applications),
                        pg_temp.check_p(jsonb_build_array(pg_temp.finding('unknown', 'Who may apply is not recorded', 'agency_work')))),
  '23514', null, 'a cause that is not one of the engine''s reasons is refused');
select throws_ok(format($$select grant_check_save(%s, %L)$$, (select id from grant_applications),
                        pg_temp.check_p(jsonb_build_array(pg_temp.finding('met', null, 'missing_facts')))),
  '23514', null, 'a decided finding has no cause');

-- ---------------------------------------------------------------- item 3: the need a rule or statement creates

select is(array(select q.needs_fact_key from grant_requirements q where q.opportunity_id = pg_temp.grant_id() order by q.id),
  array['employees', 'service_area', null, null],
  'item 3: a rule stores the fact its kind reads (a location by its basis); a cost share and a rule judged by hand store none');
update grant_requirements set needs_fact_key = 'website' where requirement_text = 'Needs at most 50 employees';
update grant_requirements set kind = 'min_years', rule = '{"years": 2}' where requirement_text = 'Needs to serve Kansas';
select is(array(select q.needs_fact_key || '/' || coalesce(q.needs_doc_kind, '-') from grant_requirements q where q.opportunity_id = pg_temp.grant_id() order by q.id limit 2),
  array['employees/-', 'founded_on/-'], 'code fills it on every write: a hand-set need does not stand, and a rule decided again is typed again');
update grant_requirements set kind = 'location', rule = '{"states": ["KS"], "basis": "service_area"}' where requirement_text = 'Needs to serve Kansas';
select is(array(select coalesce(i.needs_fact_key, '-') || '/' || coalesce(i.needs_doc_kind, '-')
                from grant_funder_profiles p cross join lateral grant_profile_visible_items(p.id, pg_temp.agency()) i where p.opportunity_id = pg_temp.grant_id() order by i.position),
  array['-/support_letter', '-/-', 'founded_on/-', '-/-'],
  'a statement stores its attachment''s kind, or the fact its eligibility rule reads; a page limit and an untyped statement store none (and the research reads them)');
select is(array[pg_temp.missing('model', '{"needed_doc_kind": "support_letter"}', pg_temp.rule_ref('Needs at most 50 employees')),
                pg_temp.missing('model', '{"needed_fact_key": "founded_on"}', pg_temp.rule_ref('Needs at most 50 employees')),
                pg_temp.missing('model', '{"needed_fact_key": "employees"}', pg_temp.item_ref(0)),
                pg_temp.missing('model', '{"needed_doc_kind": "project_budget"}', pg_temp.item_ref(0))],
  array['cause_need_differs', 'cause_need_differs', 'cause_need_differs', 'cause_need_differs'],
  'gap 6: a claim naming another need than the cited typed rule or statement creates is refused');
select is(array[pg_temp.missing('model', '{"needed_fact_key": "employees"}', pg_temp.rule_ref('Needs at most 50 employees')),
                pg_temp.missing('model', '{"needed_doc_kind": "support_letter"}', pg_temp.item_ref(0)),
                pg_temp.missing('model', '{"needed_doc_kind": "support_letter"}', pg_temp.rule_ref('Cost sharing is required')),
                pg_temp.missing('model', '{"needed_other": "The payroll records for last year"}', pg_temp.rule_ref('Needs at most 50 employees'))],
  array[null, null, null, null]::text[],
  'its own need stands, and so do an untyped cause and a need in words (the model bar measures those)');

-- ---------------------------------------------------------------- item 4: a staff request for evidence already given

select is(array[pg_temp.missing('staff', '{"needed_fact_key": "employees"}', pg_temp.rule_ref('Cost sharing is required')),
                pg_temp.missing('staff', '{"needed_doc_kind": "business_plan"}', pg_temp.rule_ref('Cost sharing is required')),
                pg_temp.missing('staff', '{"needed_doc_kind": "registration"}', pg_temp.rule_ref('Cost sharing is required')),
                pg_temp.missing('staff', '{"needed_other": "Amount wanted."}', pg_temp.rule_ref('Cost sharing is required'))],
  array['fact_already_usable', 'document_already_held', 'fact_already_usable', 'fact_already_usable'],
  'item 4: a person''s request for a usable fact, a document in hand, a registration its fact shows, or a fact by its name is refused');
select is(array[pg_temp.missing('staff', '{"needed_doc_kind": "support_letter"}', pg_temp.rule_ref('Cost sharing is required')),
                pg_temp.missing('staff', '{"needed_fact_key": "founded_on"}', pg_temp.rule_ref('Cost sharing is required')),
                pg_temp.missing('model', '{"needed_fact_key": "employees"}', pg_temp.rule_ref('Cost sharing is required'))],
  array[null, null, null]::text[],
  'an unread document and a key whose newest fact lost its document are asked for; a model claim is checkBrief''s to drop');

-- ---------------------------------------------------------------- item 9: a verified fact cites the newest fact of its key

-- Task 42d fix round 1 (M-1): a person's claim is held to the newest value here; a code or model claim at the save (grants_p3_gate_fix_seven)
create function pg_temp.verified(p_fact text) returns text language sql as $$
  select pg_temp.valid(jsonb_build_object('claim_type', 'verified_fact', 'origin', 'staff', 'text', 'The customer has its staff.', 'needed_fact_key', null,
                                          'needed_doc_kind', null, 'needed_other', null),
                       jsonb_build_array(jsonb_build_object('kind', 'fact', 'fact_id', pg_temp.fact(p_fact)))) $$;
select is(array[pg_temp.verified('The customer has 11 employees.'), pg_temp.verified('The customer has 12 employees.'), pg_temp.verified('Founded on June 15, 2009.')],
  array['fact_not_usable', null, 'fact_not_usable'],
  'item 9: an older value of a known key, and the value a newer fact displaced before it lost its document, are never verified facts');

-- ---------------------------------------------------------------- item 2: the client never accepts the agency's own work

insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needed_other, needs)
  select b.client_id, b.workspace_id, b.id, v.section, v.pos, 'missing_evidence', v.t, v.origin, v.other, v.needs
  from grant_strategy_briefs b cross join (values ('missing_evidence', 0, 'Who may apply is not recorded yet.', 'code', 'Who may apply is not recorded', 'agency'),
                                                  ('missing_evidence', 1, 'A letter of support from the county is needed.', 'model', 'A letter from the county', 'none')) v (section, pos, t, origin, other, needs)
  where b.version = 1;
create function pg_temp.claim(p_text text) returns bigint language sql security definer as $$ select id from public.grant_brief_claims where text = p_text $$;
create function pg_temp.so(p_step text) returns jsonb language sql as $$
  select jsonb_build_object('application_id', (select id from public.grant_applications), 'step_key', p_step, 'kind', 'client_confirmed',
    'person_name', 'Ines Rivera', 'person_role', 'Owner of the business', 'note', 'Confirmed on a call with the owner.', 'points_acknowledged', '[]'::jsonb) $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true) $$;
grant execute on function pg_temp.claim(text), pg_temp.so(text), pg_temp.as_user(text) to authenticated;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok(format($$select grant_signoff_add(%L)$$, pg_temp.so('evidence:' || pg_temp.claim('Who may apply is not recorded yet.'))), '22023',
  'This item is your agency''s own work, not evidence the client gives. Open the link beside it to do it.',
  'item 2: the client''s acceptance of the agency''s own work is refused');
select lives_ok(format($$select grant_signoff_add(%L)$$, pg_temp.so('evidence:' || pg_temp.claim('A letter of support from the county is needed.'))),
  'the client''s own missing item is accepted as before');
reset role;
select set_config('request.jwt.claims', '', true); -- the worker saves with no member session

-- ---------------------------------------------------------------- item 8: a link added during the build never throws the paid work away

insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, recommendation_cap)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 2, 'building', repeat('c', 64), 'investigate' from grant_applications a;
-- what the build read, before a fifth record was linked during its last call
create temp table read_then as select public.grant_award_pattern_numbers(pg_temp.grant_id()) as n;
insert into grant_award_links (award_id, opportunity_id, match_level) select id, pg_temp.grant_id(), 'program' from grant_awards where source_id = 'g-five-5';
-- the save of one code pattern over the records p_basis counts (its numbers), passing p_numbers as the numbers the build read
create function pg_temp.save_p(p_numbers jsonb, p_basis jsonb) returns jsonb language sql as $$
  select jsonb_build_object('claims', jsonb_build_array(jsonb_build_object('key', 'p1', 'section', 'comparable_awards', 'claim_type', 'historical_pattern', 'origin', 'code',
      'text', 'In the award records retrieved, most went to small businesses.',
      'computed', private.grant_pattern_value(p_basis, 'recipient_class_share', '{"recipient_class": "small_business"}'),
      'refs', (select jsonb_agg(jsonb_build_object('kind', 'award', 'id', x::bigint)) from jsonb_array_elements_text(p_basis -> 'award_ids') x))),
    'section_notes', (select jsonb_object_agg(s, 'no_supported_claims') from unnest(array['eligibility', 'mission_fit', 'criteria', 'strengths', 'weaknesses', 'missing_evidence',
                                                                                       'objectives', 'positioning', 'budget', 'risks', 'recommendation']) s),
    'dropped', 0, 'recommendation_proposed', null, 'recommendation_cap', 'investigate', 'prompt_version', 'brief-2', 'schema_version', 's1')
    || case when p_numbers is null then '{}'::jsonb else jsonb_build_object('award_numbers', p_numbers) end $$;
select throws_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief(2), pg_temp.save_p(null, (select n from read_then))), '23514', null,
  'without the numbers the build read, the pattern over the records then linked is refused (as before)');
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief(2), pg_temp.save_p((select n from read_then), (select n from read_then))),
  'item 8: with the numbers the build read, the save keeps the paid work');
select is((select b.status || ': ' || b.stale_reason from grant_strategy_briefs b where b.version = 2),
  'stale: The award records linked to this grant changed while it was built.', -- fix round 1 (I-3): the reason the notice tells too
  'and the brief is out of date, so it is built again before it is approved');
select is((select count(*)::int from notifications n where n.engine_key like 'grant_brief_stale_at_save:%'), 1, 'the workspace''s staff are told once');
-- the worker's numbers carry no as_of (patterns.ts Answer drops it), so the same numbers without it are no change
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, recommendation_cap)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 3, 'building', repeat('f', 64), 'investigate' from grant_applications a;
create temp table read_now as select public.grant_award_pattern_numbers(pg_temp.grant_id()) as n;
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief(3), pg_temp.save_p((select n - 'as_of' from read_now), (select n from read_now))),
  'a build that read the records linked now saves');
select is((select b.status from grant_strategy_briefs b where b.version = 3), 'ready', 'and it is ready: the time the listings were read is no change');

select * from finish();
rollback;
