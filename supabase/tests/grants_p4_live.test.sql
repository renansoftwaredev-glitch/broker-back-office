begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(167);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 26a (ruling T26-a; contract §5, §8.2; whole-branch review I4; security review S-M1): the currency of a stored
-- input (private.grant_writer_input_current) and the checks the take will run on a caller's input (private.grant_writer_input_check), on
-- live Phase 2 and Phase 3 rows written here as the superuser (rolled back). Agency 1: O owner, S staff assigned to client F (funding) and on
-- its workspace W. Agency 2: O2 owner of client G and its workspace WB. A live public grant g (content hash h-1) with its NOFO (sections
-- s1 rules, s2 a sample, s3 the page limit), research version 1 (one submission item i1 quoting s3) approved by agency 1, agency 1's drafted
-- rule q (from i1) and agency 2's own rule qb; in W an application A at strategy_approval, Eligible on check c with assessment s shown, a
-- confirmed fact f, a finding on c, an approved brief b (Proceed) with one claim citing s1, an award linked to g and a business plan; WB's
-- fact fb. The packet is A's research as these rows give it, one ref of every kind.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c join (values ('F', 'X'), ('G', 'Z')) v (c, n) on v.c = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, '44444444-4444-4444-4444-444444444444' from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'X';

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, opportunity_number, funder_name, official_url, source_status,
                                 content_hash, award_floor_cents, award_ceiling_cents, cost_sharing, close_date, close_at, close_tz, close_time_basis, close_date_text)
  values ('grants_gov', 'p4-live', 'live', 'https://api.grants.gov', 'Rural broadband grant', 'LIVE-26', 'Department of Tests',
          'https://grants.gov/search-results-detail/p4-live', 'posted', 'h-1', 1000000, 5000000, false, '2027-03-04', '2027-03-04T22:00:00Z',
          'America/New_York', 'stated', 'March 4, 2027, 5:00 PM Eastern');
-- the stack holds other public grants and their research: every row below is found through these
create function pg_temp.g() returns bigint language sql stable as $$ select id from public.grant_opportunities where source_id = 'p4-live' $$;
create function pg_temp.k() returns bigint language sql stable as $$ select id from public.grant_knowledge_items where opportunity_id = pg_temp.g() $$;
create function pg_temp.sec(p_no int) returns bigint language sql stable as $$
  select id from public.grant_knowledge_sections where item_id = pg_temp.k() and section_no = p_no $$;
create function pg_temp.prof() returns bigint language sql stable as $$
  select id from public.grant_funder_profiles where opportunity_id = pg_temp.g() and version = 1 $$;
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  values ('program', pg_temp.g(), 'nofo', 'Live NOFO', 'https://grants.gov/p4-live/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live',
          'https://grants.gov');
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (pg_temp.k(), repeat('1', 64), 'read', true, '{0}', 'https://grants.gov', 'live');
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, t.n, t.heading, 0, char_length(t.body), repeat(t.n::text, 64), t.body
  from grant_knowledge_versions v,
    (values (1, 'Program rules', 'Only small businesses located in the United States may apply. Projects must serve rural communities.'),
            (2, 'Sample', 'A sample narrative opens with the need it meets.'),
            (3, 'Page limits', 'The project narrative may not exceed 10 pages.')) t (n, heading, body)
  where v.item_id = pg_temp.k();
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.id = pg_temp.k();

insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  select pg_temp.g(), 1, 'ready', repeat('b', 64), array[v.id], 'live' from grant_knowledge_versions v where v.item_id = pg_temp.k();
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, value, section_id, quote, char_start, char_end, page, occurrences, support)
  select pg_temp.prof(), 0, 'extract', 'submission_rule', 'official_requirement', 'The project narrative is limited to 10 pages.',
         '{"kind": "page_limit", "number": 10, "unit": "pages", "name": "Project narrative", "doc_kind": null}', s.id, s.text, 0, char_length(s.text), 1, 1, 'code'
  from grant_knowledge_sections s where s.id = pg_temp.sec(3);
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
  select a.id, pg_temp.prof(), repeat('b', 64), true, now(), now() from agencies a where a.name = 'agency-1';
insert into grant_requirements (opportunity_id, owner_agency_id, kind, requirement_text, citation_url, citation_section, severity, origin, review_state,
                                derived_from_hash, approved_hash, profile_item_id)
  select pg_temp.g(), a.id, 'other', v.t, 'https://grants.gov/p4-live/nofo', 'Program rules', 'hard', v.origin, 'approved', 'h-1', 'h-1',
         case when v.origin = 'document_extract' then (select id from grant_profile_items where profile_id = pg_temp.prof()) end
  from agencies a
  join (values ('agency-1', 'document_extract', 'Applicants must be small businesses.'), ('agency-2', 'staff', 'Applicants must serve Ohio.')) v (n, origin, t)
    on a.name = v.n;

insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, pg_temp.g(), 'strategy_approval', 'eligible' from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'X';
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
  select w.client_id, w.id, 'legal_name', v.claim, v.val::jsonb, 'staff_entry', 'confirmed', '44444444-4444-4444-4444-444444444444', now(), 'Seen on the filing'
  from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('X', 'Legal name: Live Test LLC', '"Live Test LLC"'), ('Z', 'Legal name: Other Agency LLC', '"Other Agency LLC"')) v (k, claim, val) on v.k = k.name;
insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version,
                                      trigger, checked_at)
  select client_id, workspace_id, id, opportunity_id, 'eligible', 'open', 'h-1', 'grants-eligibility-1', 'manual', now() from grant_applications;
update grant_applications set latest_check_id = (select id from grant_eligibility_checks);
insert into grant_eligibility_findings (workspace_id, check_id, requirement_id, kind, outcome, severity, requirement_text, citation_url, explanation)
  select c.workspace_id, c.id, (select id from grant_requirements where origin = 'document_extract'), 'other', 'met', 'hard',
         'Applicants must be small businesses.', 'https://grants.gov/p4-live/nofo', 'The applicant is a small business.'
  from grant_eligibility_checks c;
insert into grant_assessments (client_id, workspace_id, application_id, eligibility_check_id, match_points, match_possible, package_in_hand, package_total,
                               research_confidence, components, inputs_hash, engine_version, computed_at)
  select client_id, workspace_id, application_id, id, 10, 20, 1, 2, 'medium', '{}', repeat('a', 64), 'grants-assess-1', now() from grant_eligibility_checks;
update grant_applications set latest_assessment_id = (select id from grant_assessments);
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, opportunity_hash, profile_id,
                                   profile_inputs_hash, eligibility_check_id, facts_used, recommendation, professional_review, approved_by, approved_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'approved', repeat('c', 64), now(), 'h-1', pg_temp.prof(),
         repeat('b', 64), a.latest_check_id,
         (select jsonb_agg(jsonb_build_object('id', f.id, 'state', 'confirmed')) from grant_facts f where f.workspace_id = a.workspace_id),
         'proceed', 'waived', '11111111-1111-1111-1111-111111111111', now()
  from grant_applications a;
insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin)
  select client_id, workspace_id, id, 'strengths', 0, 'verified_fact', 'The applicant is a small business located in the United States.', 'code'
  from grant_strategy_briefs;
insert into grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, section_id, quote, char_start, char_end)
  select c.client_id, c.workspace_id, c.brief_id, c.id, 'section', pg_temp.sec(1), 'Only small businesses located in the United States may apply.', 0,
         char_length('Only small businesses located in the United States may apply.')
  from grant_brief_claims c;
insert into grant_awards (source_id, official_url, retrieved_from, data_origin, title, recipient_name, amount_obligated_cents, award_date)
  values ('p4-live-award', 'https://www.usaspending.gov/award/p4-live-award', 'https://api.usaspending.gov', 'live', 'Rural broadband pilot', 'Prairie Co', 25000000, '2025-06-30');
insert into grant_award_links (award_id, opportunity_id, match_level)
  select id, pg_temp.g(), 'exact' from grant_awards where source_id = 'p4-live-award';
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select w.client_id, w.company_id, 'grant_evidence', 'live-plan-1.pdf', 'application/pdf', 10, 'stored', 'staff', w.client_id || '/' || gen_random_uuid()
  from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'X';
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select d.client_id, d.company_id, w.id, d.id, 'business_plan' from vault_documents d join grant_workspaces w on w.company_id = d.company_id;

create temp table fx as
select a.id as app, a.workspace_id as ws, a.opportunity_id as grant_id, a.latest_check_id as chk, a.latest_assessment_id as assess,
       (select id from agencies where name = 'agency-1') as agency,
       pg_temp.prof() as profile,
       (select f.id from grant_facts f where f.workspace_id = a.workspace_id) as fact,
       (select f.id from grant_facts f where f.workspace_id <> a.workspace_id) as fact_b,
       (select id from grant_eligibility_findings) as finding,
       (select id from grant_requirements where origin = 'document_extract') as req,
       (select id from grant_requirements where origin = 'staff') as req_b,
       (select id from grant_profile_items where profile_id = pg_temp.prof()) as item,
       (select id from grant_strategy_briefs) as brief,
       (select id from grant_brief_claims) as claim,
       (select id from grant_awards where source_id = 'p4-live-award') as award,
       pg_temp.sec(1) as s1, pg_temp.sec(2) as s2, pg_temp.sec(3) as s3,
       (select id from grant_documents) as doc
from grant_applications a;

-- A's research as a whole WriterInputV1 (only the fields the checks and the refs walk read are filled)
create temp table pk as
select jsonb_build_object(
  'contractVersion', 'writer-packet/1', 'origin', 'phase3', 'dataOrigin', 'live', 'takenAt', '2026-11-22T00:00:00+00:00',
  'opportunity', private.grant_writer_header(o),
  'packet', jsonb_build_object(
    'application', jsonb_build_object('id', x.app, 'workspaceId', x.ws, 'opportunityId', x.grant_id),
    'versions', jsonb_build_object('opportunityHash', 'h-1', 'profileInputsHash', repeat('b', 64), 'briefInputsHash', repeat('c', 64), 'checkId', x.chk,
                                   'engineVersion', 'grants-eligibility-1', 'assessVersion', 'grants-assess-1'),
    'aiUse', jsonb_build_object('rule', 'not_stated', 'ruleId', null, 'citation', null, 'scope', 'strategy_outline_review_only', 'disclosureText', null),
    'eligibility', jsonb_build_object('decision', 'eligible', 'findings', jsonb_build_array(jsonb_build_object(
      'id', x.finding, 'requirementId', x.req, 'kind', 'other', 'outcome', 'met', 'text', 'The applicant is a small business.', 'factId', null,
      'claim_type', 'verified_fact'))),
    'requirements', jsonb_build_object(
      'rules', jsonb_build_array(jsonb_build_object('id', x.req, 'kind', 'other', 'text', 'Applicants must be small businesses.', 'severity', 'hard',
        'claim_type', 'official_requirement',
        'citation', jsonb_build_object('sectionId', x.s3, 'quote', 'The project narrative may not exceed 10 pages.', 'title', 'Live NOFO'))),
      'submission', jsonb_build_array(jsonb_build_object('id', x.item, 'part', 'submission_rule', 'claim_type', 'official_requirement',
        'text', 'The project narrative is limited to 10 pages.',
        'citation', jsonb_build_object('sectionId', x.s3, 'quote', 'The project narrative may not exceed 10 pages.', 'title', 'Live NOFO')))),
    'rubric', jsonb_build_object('published', true, 'criteria', '[]'::jsonb),
    'awards', jsonb_build_object('comparables', jsonb_build_array(jsonb_build_object('id', x.award, 'claim_type', 'verified_fact',
      'title', 'Rural broadband pilot', 'recipientName', 'Prairie Co', 'amountObligatedCents', 25000000, 'awardDate', '2025-06-30'))),
    'strategy', jsonb_build_object('briefId', x.brief, 'recommendation', 'proceed', 'sections', jsonb_build_object('strengths', jsonb_build_array(
      jsonb_build_object('id', x.claim, 'claim_type', 'verified_fact', 'text', 'The applicant is a small business located in the United States.',
        'citations', jsonb_build_array(jsonb_build_object('sectionId', x.s1, 'quote', 'Only small businesses located in the United States may apply.',
                                                          'title', 'Live NOFO')))))),
    'client', jsonb_build_object(
      'facts', jsonb_build_array(jsonb_build_object('id', x.fact, 'claim_type', 'verified_fact', 'fieldKey', 'legal_name', 'value', 'Live Test LLC',
        'claim', 'Legal name: Live Test LLC', 'quote', null)),
      'documents', jsonb_build_array(jsonb_build_object('id', x.doc, 'kind', 'business_plan', 'docDate', null))),
    'guidance', jsonb_build_object(
      'examples', jsonb_build_array(jsonb_build_object('sectionId', x.s2, 'title', 'Live NOFO', 'heading', 'Sample', 'maxQuoteWords', null,
        'text', 'A sample narrative opens with the need it meets.')),
      'sections', jsonb_build_array(jsonb_build_object('id', x.s1, 'title', 'Live NOFO', 'heading', 'Program rules', 'maxQuoteWords', null,
        'text', 'Only small businesses located in the United States may apply. Projects must serve rural communities.'))))) as j
from fx x join grant_opportunities o on o.id = x.grant_id;
grant select on fx, pk to authenticated;

-- the research A froze, written as the database owner past the GR120 take (rolled back)
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'phase3', 'live', pk.j #> '{packet,versions}', pk.j, repeat('e', 64),
         'strategy_outline_review_only', 'not_stated'
  from grant_applications a, pk;
create function pg_temp.current() returns boolean language sql as $$
  select private.grant_writer_input_current((select max(id) from public.grant_writer_inputs where origin = 'phase3'))
$$;
-- every row back as it was written, after a change: Phase 3's triggers mark the brief stale and clear the assessment shown on several of them
create function pg_temp.restore() returns void language sql as $$
  delete from public.grant_ai_use_rules where opportunity_id = pg_temp.g();
  delete from public.grant_funder_profiles where opportunity_id = pg_temp.g() and version > 1;
  update public.grant_opportunities set content_hash = 'h-1', data_origin = 'live'
  where id = (select grant_id from fx) and (content_hash <> 'h-1' or data_origin <> 'live');
  update public.grant_profile_reviews set inputs_hash = repeat('b', 64) where profile_id = pg_temp.prof() and inputs_hash <> repeat('b', 64);
  update public.grant_facts set claim = 'Legal name: Live Test LLC' where id = (select fact from fx) and claim <> 'Legal name: Live Test LLC';
  update public.grant_assessments set engine_version = 'grants-assess-1' where engine_version <> 'grants-assess-1';
  update public.grant_applications set eligibility_decision = 'eligible', latest_check_id = (select chk from fx) where id = (select app from fx);
  update public.grant_applications set latest_assessment_id = (select assess from fx) where id = (select app from fx);
  update public.grant_strategy_briefs set status = 'approved', stale_reason = null, inputs_hash = repeat('c', 64), ai_rule = null where id = (select brief from fx);
$$;
-- the input check's answer: ok, or the code, hint and detail it refused with
create function pg_temp.check(p jsonb) returns text language plpgsql as $$
declare
  v_state text;
  v_hint text;
  v_detail text;
begin
  perform private.grant_writer_input_check((select app from fx), p);
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_hint = pg_exception_hint, v_detail = pg_exception_detail;
  return concat_ws(' ', v_state, nullif(v_hint, ''), nullif(v_detail, ''));
end $$;
-- the packet with p_path set to p_value
create function pg_temp.forged(p_path text[], p_value jsonb) returns jsonb language sql as $$ select jsonb_set(j, p_path, p_value) from pk $$;

-- ---------------------------------------------------------------- no API role calls them (Task 26c tests the take's grant below)

select is(array(select r || ' ' || f from unnest(array['anon', 'authenticated', 'service_role']) r,
                  unnest(array['private.grant_writer_header(public.grant_opportunities)', 'private.grant_writer_research_current(bigint, jsonb)',
                               'private.grant_writer_input_current(bigint)', 'private.grant_writer_input_check(bigint, jsonb)']) f
                where has_function_privilege(r, f, 'execute')), '{}'::text[], 'no API role executes the four functions');

-- ---------------------------------------------------------------- currency of a stored input (contract §8.2, WB-I4)

select is(pg_temp.current(), true, 'a phase3 input on rows that have not changed is current');
update grant_opportunities set content_hash = 'h-2' where id = pg_temp.g();
update grant_strategy_briefs set status = 'approved', stale_reason = null; -- Phase 3's trigger marked it stale: the hash alone flips it
select is(pg_temp.current(), false, 'a new content_hash on the grant');
select pg_temp.restore();
update grant_profile_reviews set inputs_hash = repeat('d', 64);
select is(pg_temp.current(), false, 'a new hash on the agency''s review of the research');
select pg_temp.restore();
insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  select opportunity_id, 2, 'ready', repeat('f', 64), source_version_ids, 'live' from grant_funder_profiles where id = pg_temp.prof();
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
  select (select agency from fx), id, inputs_hash, true, now(), now() from grant_funder_profiles where opportunity_id = pg_temp.g() and version = 2;
select is(pg_temp.current(), false, 'a new research version, approved');
select pg_temp.restore();
insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version,
                                      trigger, checked_at)
  select client_id, workspace_id, application_id, opportunity_id, 'eligible', 'open', 'h-1', 'grants-eligibility-1', 'manual', now() from grant_eligibility_checks;
update grant_applications set latest_check_id = (select max(id) from grant_eligibility_checks);
update grant_applications set latest_assessment_id = (select assess from fx); -- the trigger cleared it: the check alone flips it
select is(pg_temp.current(), false, 'a new eligibility check');
select pg_temp.restore();
update grant_applications set eligibility_decision = 'needs_verification';
update grant_strategy_briefs set status = 'approved', stale_reason = null;
select is(pg_temp.current(), false, 'the decision is no longer Eligible');
select pg_temp.restore();
update grant_strategy_briefs set status = 'stale', stale_reason = 'A fact was edited.';
select is(pg_temp.current(), false, 'the brief is no longer approved');
select pg_temp.restore();
update grant_strategy_briefs set inputs_hash = repeat('9', 64);
select is(pg_temp.current(), false, 'a new brief hash');
select pg_temp.restore();
update grant_assessments set engine_version = 'grants-assess-2';
select is(pg_temp.current(), false, 'the assessment shown has another engine version');
select pg_temp.restore();
-- WB-I4: the funder's AI rule now, and its disclosure wording
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text, recorded_by, approved_by, approved_at)
  select s.opportunity_id, x.agency, 'disclosure_required', i.id, s1.id, 'Only small businesses located in the United States may apply.', i.source_url,
         'This application was drafted with help from software.', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', now()
  from fx x join grant_applications s on s.id = x.app join grant_knowledge_items i on i.id = pg_temp.k() join grant_knowledge_sections s1 on s1.id = x.s1;
select is(pg_temp.current(), false, 'an AI rule recorded since: the rule is not the one the input froze');
update grant_writer_inputs set superseded_at = now() where origin = 'phase3'; -- one current input per application
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select client_id, workspace_id, application_id, contract_version, origin, data_origin, versions,
         jsonb_set(packet, '{packet,aiUse}', jsonb_build_object('rule', 'disclosure_required', 'ruleId', (select id from grant_ai_use_rules), 'citation', null,
                   'scope', 'full_drafting', 'disclosureText', 'This application was drafted with help from software.',
                   'disclosures', jsonb_build_array(jsonb_build_object('ruleId', (select id from grant_ai_use_rules))))),
         packet_hash, 'full_drafting', 'disclosure_required'
  from grant_writer_inputs where origin = 'phase3';
select is(pg_temp.current(), true, 'an input that froze that rule and its wording is current');
update grant_ai_use_rules set disclosure_text = 'Disclose any use of software to draft text.';
select is(pg_temp.current(), false, 'the rule''s disclosure wording changed');
-- the first input again, the rule gone
select pg_temp.restore();
delete from grant_writer_inputs where id = (select max(id) from grant_writer_inputs);
update grant_writer_inputs set superseded_at = null;
-- a fact edit: no versions column records it; Phase 3's trigger marks the brief that used it stale
update grant_facts set claim = 'Legal name: Live Test Holdings LLC' where id = (select fact from fx);
select is(pg_temp.current(), false, 'a fact the brief used was edited: the brief went stale');
update grant_strategy_briefs set status = 'approved', stale_reason = null;
update grant_applications set latest_assessment_id = (select assess from fx);
select is(pg_temp.current(), true, 'a fact edit reaches currency only through the brief (the input check hashes the fact itself)');
select pg_temp.restore();
select is(pg_temp.current(), true, 'every row as it was written: current again');
update grant_writer_inputs set superseded_at = now();
select is(pg_temp.current(), false, 'a superseded input is not current');
update grant_writer_inputs set superseded_at = null;
select is(private.grant_writer_input_current(-1), false, 'an input that does not exist is not current');
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-live-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/26', 'posted', 'h-f');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select x.client_id, x.workspace_id, o.id, 'strategy_approval' from grant_applications x, grant_opportunities o where o.source_id = 'p4-live-fixture';
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{"checkId": -1}', '{"packet": {"versions": {"checkId": -1}}}', repeat('e', 64),
         'strategy_outline_review_only', 'not_stated'
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id where o.source_id = 'p4-live-fixture';
select set_config('app.grants_seed', 'off', true);
select is(private.grant_writer_input_current((select id from grant_writer_inputs where origin = 'fixture')), true,
  'a fixture input is current while nothing supersedes it (as inputCurrent), its hand-written versions never compared');

-- ---------------------------------------------------------------- the take's checks (S-M1)

-- rows the checks must refuse, written now so the currency cases above never saw them: in W an expired fact (city), an older NAICS fact an
-- edit replaced, and a document fact whose document was disposed of; sources outside the research (a licensed guide whose licence ended, a
-- replaced policy and its successor, another grant's NOFO, agency 2's own notice); agency 2's own statement on g's research; in WB an
-- application with a check, a finding, a brief and a claim, and a business plan; an award linked only to agency 2's private grant
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by, confirmed_at, confirm_note,
                         valid_until)
  select w.client_id, w.id, v.k, v.claim, v.val::jsonb, v.src, case when v.src = 'document' then d.id end, case when v.src = 'document' then 'page 1' end,
         case when v.src = 'document' then '[document disposed]' end, 'confirmed', '44444444-4444-4444-4444-444444444444', now(), 'Seen on the filing', v.until
  from grant_workspaces w join companies k on k.id = w.company_id join vault_documents d on d.company_id = w.company_id,
    (values ('city', 'City: Bend', '"Bend"', 'staff_entry', current_date - 1), ('naics', 'NAICS code: 517111', '"517111"', 'staff_entry', null::date),
            ('service_area', 'Service area: rural Oregon', '"rural Oregon"', 'document', null)) v (k, claim, val, src, until)
  where k.name = 'X';
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note, supersedes_id)
  select client_id, workspace_id, 'naics', 'NAICS code: 517112', '"517112"', 'staff_entry', 'confirmed', '44444444-4444-4444-4444-444444444444', now(),
         'Corrected on the filing', id
  from grant_facts where claim = 'NAICS code: 517111';
-- Task 26c (ruling S3-e): two free claims whose last day is read on the client's day: the day before it at UTC+14, and the day itself at
-- UTC-11 (25 hours apart, so at any hour one of the two falls on another date than the database's UTC date)
insert into grant_facts (client_id, workspace_id, claim, source, state, confirmed_by, confirmed_at, confirm_note, valid_until)
  select w.client_id, w.id, v.claim, 'staff_entry', 'confirmed', '44444444-4444-4444-4444-444444444444', now(), 'Seen on the filing',
         (now() at time zone v.tz)::date + v.days
  from grant_workspaces w join companies k on k.id = w.company_id,
    (values ('The board meets every month.', 'Pacific/Kiritimati', -1), ('The office opens at nine.', 'Pacific/Pago_Pago', 0)) v (claim, tz, days)
  where k.name = 'X';
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-live-two', 'live', 'https://api.grants.gov', 'Another grant', 'https://grants.gov/search-results-detail/p4-live-two', 'posted', 'h-two');
insert into grant_opportunities (source_key, source_id, owner_agency_id, review_state, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  select 'staff', 'p4-live-private-b', id, 'approved', 'live', 'https://example.org', 'Agency two''s grant', 'https://example.org/p4-live-private-b', 'open', 'h-b'
  from agencies where name = 'agency-2';
insert into grant_knowledge_items (scope, opportunity_id, owner_agency_id, doc_type, title, source_url, licence_status, licence_scope, licence_basis,
                                   licence_expires_on, evidence_label, reviewed_by, data_origin, retrieved_from)
  select v.scope, (select id from grant_opportunities where source_id = v.opp), (select id from agencies where name = v.owner), v.doc_type, v.title,
         case when v.licence <> 'agency_owned' then 'https://example.org/p4-live/' || v.n end, v.licence, case when v.licence = 'licensed' then '{store,quote,summarize,model_processing}'::text[] end,
         'Recorded for the test', v.expires, 'verified', '11111111-1111-1111-1111-111111111111', 'live', 'https://example.org'
  from (values (1, 'global', null, 'agency-1', 'application_guide', 'Licensed guide', 'licensed', current_date - 1),
               (2, 'global', null, null, 'policy_guide', 'Current policy', 'public_domain_us_gov', null::date),
               (3, 'global', null, null, 'policy_guide', 'Replaced policy', 'public_domain_us_gov', null),
               (4, 'program', 'p4-live-two', null, 'nofo', 'Other NOFO', 'public_domain_us_gov', null),
               (5, 'global', null, 'agency-2', 'playbook', 'Agency two notice', 'agency_owned', null)) v (n, scope, opp, owner, doc_type, title, licence, expires);
update grant_knowledge_items set superseded_by = (select id from grant_knowledge_items where title = 'Current policy') where title = 'Replaced policy';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, repeat('2', 64), 'read', true, '{0}', 'https://example.org', 'live' from grant_knowledge_items
  where title in ('Licensed guide', 'Current policy', 'Replaced policy', 'Other NOFO', 'Agency two notice');
insert into grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, i.owner_agency_id, 1, 'Part one', 0, 30, repeat('3', 64), 'The words of ' || i.title || '.'
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id
  where i.title in ('Licensed guide', 'Current policy', 'Replaced policy', 'Other NOFO', 'Agency two notice');
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v
  where v.item_id = i.id and i.title in ('Licensed guide', 'Current policy', 'Replaced policy', 'Other NOFO', 'Agency two notice');
insert into grant_profile_items (profile_id, position, owner_agency_id, origin, part, claim_type, text, value, section_id, quote, char_start, char_end, page,
                                 occurrences, support)
  select pg_temp.prof(), 1, a.id, 'staff', 'submission_rule', 'official_requirement', 'The project narrative is limited to 10 pages.',
         '{"kind": "page_limit", "number": 10, "unit": "pages", "name": "Project narrative", "doc_kind": null}', s.id, s.text, 0, char_length(s.text), 1, 1, 'staff'
  from agencies a, grant_knowledge_sections s where a.name = 'agency-2' and s.id = pg_temp.sec(3);
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, pg_temp.g(), 'strategy_in_progress', 'eligible' from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'Z';
insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version,
                                      trigger, checked_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 'eligible', 'open', 'h-1', 'grants-eligibility-1', 'manual', now()
  from grant_applications a join grant_workspaces w on w.id = a.workspace_id join companies k on k.id = w.company_id where k.name = 'Z';
insert into grant_eligibility_findings (workspace_id, check_id, kind, outcome, severity, requirement_text, citation_url, explanation)
  select c.workspace_id, c.id, 'other', 'met', 'hard', 'Applicants must be small businesses.', 'https://grants.gov/p4-live/nofo', 'The applicant is a small business.'
  from grant_eligibility_checks c where c.workspace_id <> (select ws from fx);
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'ready', repeat('8', 64), now()
  from grant_applications a where a.workspace_id <> (select ws from fx);
insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin)
  select client_id, workspace_id, id, 'strengths', 0, 'verified_fact', 'The applicant is a small business located in the United States.', 'code'
  from grant_strategy_briefs where workspace_id <> (select ws from fx);
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select w.client_id, w.company_id, 'grant_evidence', 'other-plan-1.pdf', 'application/pdf', 10, 'stored', 'staff', w.client_id || '/' || gen_random_uuid()
  from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'Z';
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select d.client_id, d.company_id, w.id, d.id, 'business_plan' from vault_documents d join grant_workspaces w on w.company_id = d.company_id
  where d.file_name = 'other-plan-1.pdf';
insert into grant_awards (source_id, official_url, retrieved_from, data_origin, title, recipient_name, amount_obligated_cents, award_date)
  values ('p4-live-award-b', 'https://www.usaspending.gov/award/p4-live-award-b', 'https://api.usaspending.gov', 'live', 'Rural broadband pilot', 'Prairie Co',
          25000000, '2025-06-30');
insert into grant_award_links (award_id, opportunity_id, owner_agency_id, match_level)
  select w.id, o.id, o.owner_agency_id, 'exact' from grant_awards w, grant_opportunities o
  where w.source_id = 'p4-live-award-b' and o.source_id = 'p4-live-private-b';
create temp table ox as
select (select id from grant_facts where claim = 'City: Bend') as fact_expired,
       (select id from grant_facts where claim = 'NAICS code: 517111') as fact_replaced,
       (select id from grant_facts where claim = 'Service area: rural Oregon') as fact_gone,
       (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'Licensed guide') as s_lapsed,
       (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'Current policy') as s_current,
       (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'Replaced policy') as s_replaced,
       (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'Other NOFO') as s_other_grant,
       (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'Agency two notice') as s_b,
       (select id from grant_profile_items where owner_agency_id is not null) as item_b,
       (select id from grant_eligibility_findings where workspace_id <> (select ws from fx)) as finding_b,
       (select id from grant_brief_claims where workspace_id <> (select ws from fx)) as claim_b,
       (select id from grant_awards where source_id = 'p4-live-award-b') as award_b,
       (select id from grant_documents where workspace_id <> (select ws from fx)) as doc_b,
       (select id from grant_facts where claim = 'The board meets every month.') as fact_east,
       (select id from grant_facts where claim = 'The office opens at nine.') as fact_west;
-- an example, or a guidance section, that holds this row's words
create function pg_temp.example(p_id bigint) returns jsonb language sql as $$
  select jsonb_build_object('sectionId', s.id, 'title', i.title, 'heading', s.heading, 'text', s.text)
  from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where s.id = p_id $$;
create function pg_temp.guidance(p_id bigint) returns jsonb language sql as $$
  select jsonb_build_object('id', s.id, 'title', i.title, 'heading', s.heading, 'text', s.text)
  from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where s.id = p_id $$;
-- the facts above fired Phase 3's recheck, which cleared the assessment shown: every row back as it was written
select pg_temp.restore();

select is(pg_temp.check(j), 'ok', 'the research as the rows give it passes, every ref of every kind') from pk;
select is(pg_temp.check(pg_temp.forged('{packet,client,facts,0,claim}', '"Legal name: Invented Holdings LLC"')), 'GR100 refs fact:' || fact,
  'a packet with one fact changed is refused (S-M1)') from fx;
-- a ref's text changed, for every kind that carries text
select is(pg_temp.check(pg_temp.forged(v.path, v.val)), 'GR100 refs ' || v.kind || ':' || v.id, v.what)
from fx x cross join lateral (values
  ('{packet,eligibility,findings,0,text}'::text[], '"The applicant is a large business."'::jsonb, 'finding', x.finding, 'a finding''s text changed'),
  ('{packet,requirements,rules,0,text}', '"Applicants of any size may apply."', 'requirement', x.req, 'a requirement''s text changed'),
  ('{packet,requirements,submission,0,text}', '"The project narrative is limited to 30 pages."', 'item', x.item, 'a statement''s text changed'),
  ('{packet,strategy,sections,strengths,0,text}', '"The applicant has won this grant before."', 'claim', x.claim, 'a claim''s text changed'),
  ('{packet,awards,comparables,0,amountObligatedCents}', '99000000', 'award', x.award, 'an award''s amount changed'),
  ('{packet,guidance,sections,0,text}', '"Any business may apply."', 'section', x.s1, 'a guidance section''s text changed'),
  ('{packet,guidance,examples,0,text}', '"A sample that wins every time."', 'section', x.s2, 'an example''s text changed')) v (path, val, kind, id, what);
-- I1: what a ref may be cited as (its label, and the brief section that makes an objective a plan ref) is its row's
select is(pg_temp.check(pg_temp.forged(v.path, v.val)), 'GR100 refs ' || v.kind || ':' || v.id, v.what)
from fx x cross join lateral (values
  ('{packet,strategy,sections,strengths,0,claim_type}'::text[], '"official_requirement"'::jsonb, 'claim', x.claim, 'a claim relabelled'),
  ('{packet,requirements,submission,0,claim_type}', '"reasonable_analysis"', 'item', x.item, 'a statement relabelled')) v (path, val, kind, id, what);
select is(pg_temp.check(jsonb_set(jsonb_set(j, '{packet,strategy,sections,objectives}', j #> '{packet,strategy,sections,strengths}'),
                                  '{packet,strategy,sections,strengths}', '[]')),
          'GR100 refs claim:' || x.claim, 'a claim moved into the objectives, where it would support a plan sentence') from pk, fx x;
select is(pg_temp.check(pg_temp.forged('{packet,aiUse,scope}', '"full_drafting"')), 'GR100 versions', 'an AI scope the funder''s rule does not give (G6)');
select is(pg_temp.check(pg_temp.forged('{packet,aiUse,ruleId}', '7')), 'GR100 versions', 'an AI rule row the gate does not name');
-- a ref whose row does not exist, for every kind
select is(pg_temp.check(pg_temp.forged(v.path, '-424242')), 'GR100 refs ' || v.kind || ':-424242', v.what)
from (values ('{packet,client,facts,0,id}'::text[], 'fact', 'a fact that does not exist'),
             ('{packet,eligibility,findings,0,id}', 'finding', 'a finding that does not exist'),
             ('{packet,requirements,rules,0,id}', 'requirement', 'a requirement that does not exist'),
             ('{packet,requirements,submission,0,id}', 'item', 'a statement that does not exist'),
             ('{packet,strategy,sections,strengths,0,id}', 'claim', 'a claim that does not exist'),
             ('{packet,awards,comparables,0,id}', 'award', 'an award that does not exist'),
             ('{packet,guidance,sections,0,id}', 'section', 'a section that does not exist'),
             ('{packet,client,documents,0,id}', 'document', 'a document that does not exist')) v (path, kind, what);
-- I2: a row the research may not hold, with its own words (G2, G5)
select is(pg_temp.check(pg_temp.forged(v.path, v.val)), 'GR100 refs ' || v.kind || ':' || v.id, v.what)
from ox o cross join lateral (values
  ('{packet,client,facts,0}'::text[], jsonb_build_object('id', o.fact_expired, 'claim_type', 'verified_fact', 'claim', 'City: Bend', 'quote', null), 'fact',
   o.fact_expired, 'a fact past its last day'),
  ('{packet,client,facts,0}', jsonb_build_object('id', o.fact_replaced, 'claim_type', 'verified_fact', 'claim', 'NAICS code: 517111', 'quote', null), 'fact',
   o.fact_replaced, 'a fact an edit replaced'),
  ('{packet,client,facts,0}', jsonb_build_object('id', o.fact_gone, 'claim_type', 'verified_fact', 'claim', 'Service area: rural Oregon', 'quote', '[document disposed]'),
   'fact', o.fact_gone, 'a fact whose document was disposed of'),
  ('{packet,guidance,examples,0}', pg_temp.example(o.s_lapsed), 'section', o.s_lapsed, 'a section whose licence ended'),
  ('{packet,guidance,examples,0}', pg_temp.example(o.s_replaced), 'section', o.s_replaced, 'a section of a document a newer one replaced'),
  ('{packet,guidance,sections,0}', pg_temp.guidance(o.s_other_grant), 'section', o.s_other_grant, 'a section of another grant''s NOFO')) v (path, val, kind, id, what);
select is(pg_temp.check(pg_temp.forged('{packet,guidance,examples,0}', pg_temp.example(s_current))), 'ok', 'a current, reviewed source of no one grant passes')
from ox;
-- Task 26c (ruling S3-e): a fact's last day on the client's day, as Phase 3's builder reads it (brief.ts), never the database's UTC date
update clients set timezone = 'Pacific/Kiritimati' where name = 'F';
select is(pg_temp.check(pg_temp.forged('{packet,client,facts,0}', jsonb_build_object('id', fact_east, 'claim_type', 'verified_fact',
            'claim', 'The board meets every month.', 'quote', null))), 'GR100 refs fact:' || fact_east,
  'S3-e: a fact whose last day was the day before the client''s day (UTC+14) is refused') from ox;
update clients set timezone = 'Pacific/Pago_Pago' where name = 'F';
select is(pg_temp.check(pg_temp.forged('{packet,client,facts,0}', jsonb_build_object('id', fact_west, 'claim_type', 'verified_fact',
            'claim', 'The office opens at nine.', 'quote', null))), 'ok', 'S3-e: a fact whose last day is the client''s day (UTC-11) still holds') from ox;
update clients set timezone = 'UTC' where name = 'F';
-- sync S4 (Phase 3's FR-7 rounds 8 and 9, 20261124100212): a who-may-apply list read from the notice drafts one `other` rule judged by hand.
-- Its ref is the list's own words (from its lead-in) and its first statement's quote; the judgement that meets it is a fact with no key. A
-- statement of it removed puts the rule back to pending and expires the judgement, so neither is a ref. The rows are written here and deleted.
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 4, 'Who may apply', 0, char_length(t.body), repeat('4', 64), t.body
  from grant_knowledge_versions v, (values ('Eligible applicants: • Small businesses of the county. • Nonprofit organizations of the county.')) t (body)
  where v.item_id = pg_temp.k();
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, value, section_id, quote, char_start, char_end, page, occurrences, support)
  select pg_temp.prof(), v.n, 'extract', 'eligibility', 'official_requirement', v.q,
         jsonb_build_object('kind', 'applicant_type', 'rule', jsonb_build_object('codes', jsonb_build_array(v.code))), s.id, v.q,
         strpos(s.text, v.q) - 1, strpos(s.text, v.q) - 1 + char_length(v.q), 1, 1, 'code'
  from grant_knowledge_sections s, (values (40, 'Small businesses of the county.', '23'), (41, 'Nonprofit organizations of the county.', '12')) v (n, q, code)
  where s.id = pg_temp.sec(4);
select is((select jsonb_agg(jsonb_build_array(d.kind, d.rule, d.quote, cardinality(d.item_ids))) from private.grant_profile_drafts(pg_temp.prof(), (select agency from fx)) d),
  '[["other", {}, "Eligible applicants: • Small businesses of the county. • Nonprofit organizations of the county.", 2]]'::jsonb, 'S4: the list drafts one rule judged by hand');
insert into grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin, review_state,
                                derived_from_hash, approved_hash, profile_item_id)
  select pg_temp.g(), x.agency, d.kind, d.rule, d.quote, d.citation_url, d.citation_section, 'hard', 'document_extract', 'approved', 'h-1', 'h-1', d.item_id
  from fx x cross join lateral private.grant_profile_drafts(pg_temp.prof(), x.agency) d;
create temp table s4 as select id as rule, requirement_text as words from grant_requirements where citation_section like 'Who may apply%';
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note, requirement_id)
  select a.client_id, a.workspace_id, null, 'A small business of the county.', '{"outcome": "met"}', 'staff_entry', 'confirmed',
         '11111111-1111-1111-1111-111111111111', now(), 'Read the filing', (select rule from s4)
  from grant_applications a where a.id = (select app from fx);
select pg_temp.restore();
create function pg_temp.s4(p_quote text) returns text language sql as $$
  select pg_temp.check(jsonb_set(jsonb_set(pk.j, '{packet,requirements,rules,1}', jsonb_build_object('id', s4.rule, 'kind', 'other', 'text', s4.words,
             'severity', 'hard', 'claim_type', 'official_requirement',
             'citation', jsonb_build_object('sectionId', pg_temp.sec(4), 'quote', p_quote, 'title', 'Live NOFO')), true),
           '{packet,client,facts,1}', jsonb_build_object('id', f.id, 'claim_type', 'verified_fact', 'fieldKey', null, 'value', f.value, 'claim', f.claim, 'quote', null), true))
  from pk, s4 join grant_facts f on f.requirement_id = s4.rule
$$;
select is(pg_temp.s4('Small businesses of the county.'), 'ok', 'S4: the list''s rule, cited by its first statement, and the judgement that meets it pass');
select is(pg_temp.s4('Nonprofit organizations of the county.'), 'GR100 refs requirement:' || rule, 'S4: another entry of the list is not its citation') from s4;
-- the owner removes the list's second entry (the list's words stay as they are), and the research is approved again
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "11111111-1111-1111-1111-111111111111", "aal": "aal2"}', true);
select grant_profile_item_remove((select id from grant_profile_items where section_id = pg_temp.sec(4) and position = 41), 'Partners only, not applicants.');
select set_config('request.jwt.claims', '', true);
update grant_profile_reviews set approved_by = '11111111-1111-1111-1111-111111111111', approved_at = now() where profile_id = pg_temp.prof() and approved_at is null;
select pg_temp.restore();
select is(pg_temp.s4('Small businesses of the county.'), 'GR100 refs fact:' || f.id || ',requirement:' || s4.rule,
  'S4b: once a statement of the list is removed, its rule and the judgement on it are no refs') from s4 join grant_facts f on f.requirement_id = s4.rule;
delete from grant_facts where requirement_id = (select rule from s4);
delete from grant_requirements where id = (select rule from s4);
update grant_profile_reviews set removed_item_ids = '{}', removed_notes = '{}' where profile_id = pg_temp.prof();
delete from grant_profile_items where section_id = pg_temp.sec(4);
delete from grant_knowledge_sections where id = pg_temp.sec(4);
select pg_temp.restore();
-- a row that exists and holds the same words, but not for this agency or workspace (M4)
select is(pg_temp.check(pg_temp.forged(v.path, v.val)), 'GR100 refs ' || v.kind || ':' || v.id, v.what)
from fx x cross join ox o cross join lateral (values
  ('{packet,client,facts,0}'::text[], jsonb_build_object('id', x.fact_b, 'claim_type', 'verified_fact', 'claim', 'Legal name: Other Agency LLC', 'quote', null),
   'fact', x.fact_b, 'a fact of another agency''s workspace'),
  ('{packet,requirements,rules,0}', jsonb_build_object('id', x.req_b, 'claim_type', 'official_requirement', 'text', 'Applicants must serve Ohio.', 'citation', null),
   'requirement', x.req_b, 'another agency''s own rule on the same grant'),
  ('{packet,requirements,submission,0}', jsonb_build_object('id', o.item_b, 'claim_type', 'official_requirement', 'text', 'The project narrative is limited to 10 pages.',
     'citation', jsonb_build_object('sectionId', x.s3, 'quote', 'The project narrative may not exceed 10 pages.', 'title', 'Live NOFO')),
   'item', o.item_b, 'another agency''s own statement on the same research'),
  ('{packet,strategy,sections,strengths,0}', jsonb_build_object('id', o.claim_b, 'claim_type', 'verified_fact',
     'text', 'The applicant is a small business located in the United States.', 'citations', '[]'::jsonb), 'claim', o.claim_b, 'a claim of another agency''s brief'),
  ('{packet,awards,comparables,0}', jsonb_build_object('id', o.award_b, 'claim_type', 'verified_fact', 'title', 'Rural broadband pilot', 'recipientName', 'Prairie Co',
     'amountObligatedCents', 25000000, 'awardDate', '2025-06-30'), 'award', o.award_b, 'an award linked only to another agency''s grant'),
  ('{packet,guidance,sections,0}', pg_temp.guidance(o.s_b), 'section', o.s_b, 'a section of another agency''s own document'),
  ('{packet,eligibility,findings,0}', jsonb_build_object('id', o.finding_b, 'claim_type', 'verified_fact', 'text', 'The applicant is a small business.'),
   'finding', o.finding_b, 'a finding of another agency''s check'),
  ('{packet,client,documents,0}', jsonb_build_object('id', o.doc_b, 'kind', 'business_plan', 'docDate', null), 'document', o.doc_b,
   'a document of another agency''s workspace')) v (path, val, kind, id, what);
-- not this application's live research now
select is(pg_temp.check(pg_temp.forged('{packet,versions,checkId}', '-1')), 'GR100 versions', 'versions that are not the rows''');
select is(pg_temp.check(pg_temp.forged('{packet,application,id}', '-1')), 'GR100 versions', 'another application''s packet');
select is(pg_temp.check(pg_temp.forged('{opportunity,awardCeilingCents}', '900000000')), 'GR100 versions', 'a grant header that is not the grant''s');
-- M1: the deadline is compared as an instant
select is(pg_temp.check(pg_temp.forged('{opportunity,closeAt}', '"2027-03-04T17:00:00-05:00"')), 'ok', 'the same deadline written in another offset');
select is(pg_temp.check(pg_temp.forged('{opportunity,closeAt}', '"not a time"')), 'GR100 versions', 'a deadline that is not a time refuses GR100');
update grant_opportunities set close_at = null, close_time_basis = 'unknown' where id = pg_temp.g();
select is(pg_temp.check(jsonb_set(jsonb_set(j, '{opportunity,closeAt}', 'null'), '{opportunity,closeTimeBasis}', '"unknown"')), 'ok',
  'no deadline on the record and none in the header') from pk;
update grant_opportunities set close_at = '2027-03-04T22:00:00Z', close_time_basis = 'stated' where id = pg_temp.g();
update grant_opportunities set data_origin = 'simulated' where id = pg_temp.g();
select is(pg_temp.check(j), 'GR100 data_origin', 'a grant that is not live') from pk;
select pg_temp.restore();
update grant_funder_profiles set data_origin = 'simulated' where id = pg_temp.prof();
select is(pg_temp.check(j), 'GR100 data_origin', 'research that is not live is test data too (M7, brief.ts:288)') from pk;
update grant_funder_profiles set data_origin = 'live' where id = pg_temp.prof();

-- Task 26c (ruling T26a-c): the take is the service role's, with the client and the acting member passed in. A member's own call is refused
-- by permission; the body checks that the actor reaches the application, runs the checks above (a forged packet is refused, S-M1), then
-- stores the input as the application's research and writes its audit row with the member as the actor.
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444',
                                                           'aal', 'aal2')::text, true);
select throws_ok($$select grant_writer_input_take(a.client_id, a.id, j, '44444444-4444-4444-4444-444444444444') from pk, grant_applications a
                   where a.id = (select app from fx)$$, '42501', 'permission denied for function grant_writer_input_take',
  'staff on the workspace cannot call the take themselves: only the service role does (T26a-c)');
reset role;
select is(array(select r from unnest(array['anon', 'authenticated', 'service_role']) r
                where has_function_privilege(r, 'public.grant_writer_input_take(bigint, bigint, jsonb, uuid)', 'execute')), array['service_role'],
  'only the service role executes the take');
-- the take of p as the service role, for p_actor (staff on the workspace when not given) naming p_client (A's client when not given): ok, or
-- the code, hint and detail it refused with
create function pg_temp.take(p jsonb, p_actor uuid default '44444444-4444-4444-4444-444444444444', p_client bigint default null) returns text
language plpgsql as $$
declare
  v_state text;
  v_hint text;
  v_detail text;
begin
  perform public.grant_writer_input_take(coalesce(p_client, a.client_id), a.id, p, p_actor) from public.grant_applications a where a.id = (select app from fx);
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_hint = pg_exception_hint, v_detail = pg_exception_detail;
  return concat_ws(' ', v_state, nullif(v_hint, ''), nullif(v_detail, ''));
end $$;
grant execute on function pg_temp.take(jsonb, uuid, bigint), pg_temp.forged(text[], jsonb) to service_role;
grant select on fx, pk to service_role;
select set_config('test.claims', current_setting('request.jwt.claims', true), true), set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
select is(pg_temp.take(j, '22222222-2222-2222-2222-222222222222'), '42501', 'the service role, for an actor of another agency: 42501') from pk;
select is(pg_temp.take(j, null), '42501', 'with no actor: 42501') from pk;
select is(pg_temp.take(j, p_client => (select id from clients where name = 'G')), '42501', 'naming another client than the application''s: 42501') from pk;
-- S-M1 through the take: one fact text forged, then each typed field the check compares, one at a time
select is(pg_temp.take(pg_temp.forged('{packet,client,facts,0,claim}', '"Legal name: Invented Holdings LLC"')), 'GR100 refs fact:' || fact,
  'a forged packet (one fact text changed) is refused by the take: GR100') from fx;
select is(pg_temp.take(pg_temp.forged('{packet,strategy,sections,strengths,0,claim_type}', '"official_requirement"')), 'GR100 refs claim:' || claim,
  'a claim_type forged: GR100') from fx;
select is(pg_temp.take(jsonb_set(jsonb_set(j, '{packet,strategy,sections,objectives}', j #> '{packet,strategy,sections,strengths}'),
                                 '{packet,strategy,sections,strengths}', '[]')), 'GR100 refs claim:' || x.claim,
  'a usable_for forged (the claim moved into the objectives, where it would be a plan ref): GR100') from pk, fx x;
select is(pg_temp.take(pg_temp.forged('{packet,aiUse,scope}', '"full_drafting"')), 'GR100 versions', 'an aiUse.scope forged: GR100');
select is(pg_temp.take(pg_temp.forged('{packet,aiUse,ruleId}', '7')), 'GR100 versions', 'an aiUse.ruleId forged: GR100');
select is(pg_temp.take(pg_temp.forged('{origin}', '"fixture"')), 'GR100 data_origin', 'an input that is not Phase 3''s live research is never taken');
reset role;
select is((select count(*) from grant_writer_inputs where taken_by is not null), 0::bigint, 'a refused take stores nothing');
set local role service_role;
select is(pg_temp.take(j), 'ok', 'the service role, for staff who reach the application: the research is taken') from pk;
reset role;
select is((select array[i.origin, i.data_origin, i.taken_by::text, (i.superseded_at is null)::text, (select count(*) from grant_writer_refs r where r.input_id = i.id)::text,
                        (select count(*) from grant_writer_inputs o where o.application_id = i.application_id and o.superseded_at is null)::text]
           from grant_writer_inputs i where i.taken_by is not null),
  (select array['phase3', 'live', '44444444-4444-4444-4444-444444444444', 'true', (select count(*) from private.grant_writer_refs_of(j))::text, '1'] from pk),
  'it is the application''s one current input, the member its taker, with every ref of the packet');
select is((select array[a.actor_user_id::text, a.object_type || ':' || a.object_id, (a.after ->> 'input_id' = i.id::text)::text,
                        (a.before ->> 'input_id' is not null)::text]
           from audit_log a join grant_writer_inputs i on i.taken_by is not null where a.action = 'grant_writing.input_take'),
  (select array['44444444-4444-4444-4444-444444444444', 'grant_application:' || app, 'true', 'true'] from fx),
  'one audit row grant_writing.input_take: the member the actor, naming the input taken and the one it replaced');
select is(pg_temp.current(), true, 'the research taken is current');
select set_config('request.jwt.claims', current_setting('test.claims'), true); -- the staff member's claims again, as the cases below were written

-- ---------------------------------------------------------------- Task 26b (rulings S3-b, S3-d, S3-e, S3-g; 20261124100510)

select pg_temp.restore();
select is(pg_temp.current(), true, '26b: every row as it was written, after the take''s cases: current');
-- the stored input with p_path set to p_value, taken as the application's research now (the old one superseded); its currency
create function pg_temp.current_as(p_path text[], p_value jsonb) returns boolean language plpgsql as $$
declare
  v_id bigint;
begin
  update public.grant_writer_inputs set superseded_at = now() where origin = 'phase3' and superseded_at is null;
  insert into public.grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
    select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'phase3', 'live', pk.j #> '{packet,versions}', jsonb_set(pk.j, p_path, p_value), repeat('e', 64),
           'strategy_outline_review_only', 'not_stated'
    from public.grant_applications a, pk where a.id = (select app from fx)
    returning id into v_id;
  return private.grant_writer_input_current(v_id);
end $$;

-- S3-g: the worker's question, service role only; an input of another client is false
select is(array(select r from unnest(array['anon', 'authenticated', 'service_role']) r
                where has_function_privilege(r, 'public.grant_writer_input_current(bigint, bigint)', 'execute')), array['service_role'],
  'only the service role executes public.grant_writer_input_current (S3-g)');
select is(array(select r || ' ' || f from unnest(array['anon', 'authenticated', 'service_role']) r,
                  unnest(array['private.grant_writer_cut_words(text, integer)', 'private.grant_writer_usable_words(public.grant_knowledge_items, date)',
                               'private.grant_writer_quoted_under(text, public.grant_knowledge_items, date)']) f
                where has_function_privilege(r, f, 'execute')), '{}'::text[], 'no API role executes the three new private helpers');
create temp table cur as
  select i.id as input, a.client_id as own, (select c.id from clients c where c.name = 'G') as other
  from grant_writer_inputs i join grant_applications a on a.id = i.application_id where i.origin = 'phase3' and i.superseded_at is null;
grant select on cur to service_role;
select set_config('test.claims', current_setting('request.jwt.claims', true), true), set_config('request.jwt.claims', '{"role": "service_role"}', true); -- fix round 1 (M5): a worker's call names no member
set local role service_role;
select is(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', null, 'fix round 1 (M5): the service-role cases carry no member''s claims');
select is(public.grant_writer_input_current(own, input), true, 'the service role, for an input of the client it names: the private answer (current)') from cur;
select is(public.grant_writer_input_current(other, input), false, 'the service role, naming another client: false') from cur;
select is(public.grant_writer_input_current(own, -1), false, 'the service role, for an input that does not exist: false') from cur;
reset role;
update grant_writer_inputs set superseded_at = now() where id = (select input from cur);
set local role service_role;
select is(public.grant_writer_input_current(own, input), false, 'the service role, for a superseded input: the private answer (not current)') from cur;
reset role;
update grant_writer_inputs set superseded_at = null where id = (select input from cur);
select set_config('request.jwt.claims', current_setting('test.claims'), true); -- the staff member's claims again, as the cases below were written

-- the twin of Phase 3's cutWords: JavaScript's whitespace, "…" on the last word kept
select is(private.grant_writer_cut_words(e' One  two\u00a0three\tfour ', 2), 'One two…', 'cut to two words: any JavaScript whitespace splits, the mark joins the last word');
select is(private.grant_writer_cut_words('One two', 2), 'One two', 'a text within the limit comes whole');
select is(private.grant_writer_cut_words('One two', null), 'One two', 'no limit: whole');
select is(private.grant_writer_cut_words('One two', 0), null, 'a limit of 0: none');
select is(array[private.grant_writer_cut_words('', 2), private.grant_writer_cut_words(e' \t ', 2), private.grant_writer_cut_words('', 0)], array['', e' \t ', null],
  'fix round 1 (M6): an empty or whitespace-only text has no word, so it comes whole; at 0, none');

-- assessVersion as the builder shows it: 'none' while the current check has no assessment shown
update grant_applications set latest_assessment_id = null where id = (select app from fx);
select is(pg_temp.current(), false, 'no assessment shown now: an input that froze one is not current');
select is(pg_temp.current_as('{packet,versions,assessVersion}', '"none"'), true, 'no assessment shown now: an input that froze none is current');
select pg_temp.restore();
select is(pg_temp.current(), false, 'the assessment shown again: the input that froze none is not current');
select is(pg_temp.current_as('{packet,versions,assessVersion}', '"grants-assess-1"'), true, 'and the one that froze it is');

-- the AI gate's scope and rule id, and every fresh disclosure rule's wording, each cut to its source's licence on the client's day
insert into grant_knowledge_items (scope, opportunity_id, owner_agency_id, doc_type, title, source_url, licence_status, licence_scope, licence_basis, max_quote_words,
                                   evidence_label, reviewed_by, data_origin, retrieved_from)
  select 'program', pg_temp.g(), x.agency, 'nofo', 'Licensed funder notice', 'https://grants.gov/p4-live/licensed-notice', 'licensed',
         '{store,quote,summarize,model_processing}', 'Recorded for the test', 5, 'verified', '11111111-1111-1111-1111-111111111111', 'live', 'https://grants.gov'
  from fx x;
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text, recorded_by, approved_by, approved_at)
  select pg_temp.g(), x.agency, v.rule, case when v.licensed then (select id from grant_knowledge_items where title = 'Licensed funder notice') else pg_temp.k() end,
         x.s1, 'Only small businesses located in the United States may apply.', 'https://grants.gov/p4-live/nofo', v.t,
         '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', now()
  from fx x, (values ('disclosure_required', false, 'Say which software helped write the application.'),
                     ('disclosure_encouraged', true, 'Name each software tool in the budget justification as well, with its maker.')) v (rule, licensed, t);
create temp table ai as
  select (select id from grant_ai_use_rules where rule = 'disclosure_required' and opportunity_id = pg_temp.g()) as required,
         (select id from grant_ai_use_rules where rule = 'disclosure_encouraged' and opportunity_id = pg_temp.g()) as encouraged;
create function pg_temp.ai_use(p_rule_id bigint, p_scope text, p_text text, p_sent bigint[] default null) returns jsonb language sql as $$
  select jsonb_build_object('rule', 'disclosure_required', 'ruleId', p_rule_id, 'citation', null, 'scope', p_scope, 'disclosureText', p_text,
    'disclosures', coalesce((select jsonb_agg(jsonb_build_object('ruleId', r) order by r) from unnest(coalesce(p_sent, array[a.required, a.encouraged])) r), '[]'))
  from ai a
$$;
select is(pg_temp.current_as('{packet,aiUse}', pg_temp.ai_use(required, 'full_drafting',
            e'Say which software helped write the application.\n\nName each software tool in…')), true,
  'two fresh rules: their wordings in id order, the licensed one cut to its five words, joined by a blank line') from ai;
select is(pg_temp.current_as('{packet,aiUse}', pg_temp.ai_use(required, 'full_drafting', 'Say which software helped write the application.')), false,
  'the gate''s own rule''s wording alone (what 20261124100500 compared) is not current') from ai;
select is(pg_temp.current_as('{packet,aiUse}', pg_temp.ai_use(required, 'full_drafting',
            e'Say which software helped write the application.\n\nName each software tool in the budget justification as well, with its maker.')), false,
  'the licensed rule''s wording whole, past its licence''s words, is not current') from ai;
select is(pg_temp.current_as('{packet,aiUse}', pg_temp.ai_use(encouraged, 'full_drafting',
            e'Say which software helped write the application.\n\nName each software tool in…')), false, 'another rule id than the gate''s') from ai;
select is(pg_temp.current_as('{packet,aiUse}', pg_temp.ai_use(required, 'strategy_outline_review_only',
            e'Say which software helped write the application.\n\nName each software tool in…')), false, 'another scope than the gate''s') from ai;
-- sync S3b: the brief keeps the rule its build read, as Phase 3's save records it (20261124100206, FR-h), so the encouraged rule's source
-- change below leaves the gate's rule, and the brief, as they are; a brief that kept none is staled by any rule change
update grant_strategy_briefs set ai_rule = (select jsonb_build_object('id', s.rule_id, 'rule', s.rule) from public.grant_ai_drafting_scope((select app from fx)) s)
where id = (select brief from fx);
update grant_ai_use_rules set source_changed_at = now(), source_changed_reason = 'source_changed' where id = (select encouraged from ai);
select is(pg_temp.current_as('{packet,aiUse}', pg_temp.ai_use(required, 'full_drafting', 'Say which software helped write the application.', array[required])), true,
  'a stale rule''s wording stays out of the join') from ai;
-- sync S3c: the same change, for a brief that kept no rule (one saved before 20261124100206): Phase 3's trigger stales it, so the input is
-- not current
update grant_ai_use_rules set source_changed_at = null, source_changed_reason = null where id = (select encouraged from ai);
update grant_strategy_briefs set ai_rule = null where id = (select brief from fx);
update grant_ai_use_rules set source_changed_at = now(), source_changed_reason = 'source_changed' where id = (select encouraged from ai);
select is(pg_temp.current_as('{packet,aiUse}', pg_temp.ai_use(required, 'full_drafting', 'Say which software helped write the application.', array[required])), false,
  'the same change, for a brief that kept no rule: the brief goes stale, so the input is not current') from ai;
select pg_temp.restore();
delete from grant_knowledge_items where title = 'Licensed funder notice';

-- (c) every guidance section the input holds is still one getSection returns, its licence in term on the client's day
select is(pg_temp.current_as('{packet,guidance,examples}', jsonb_build_array(jsonb_build_object('itemId', pg_temp.k(), 'sectionId', null, 'title', 'Live NOFO',
            'heading', null, 'text', null), jsonb_build_object('sectionId', x.s2, 'title', 'Live NOFO', 'heading', 'Sample', 'maxQuoteWords', null,
            'text', 'A sample narrative opens with the need it meets.'))), true, 'an example with no section is no section to check') from fx x;
update grant_knowledge_items set superseded_by = (select id from grant_knowledge_items where title = 'Current policy') where id = pg_temp.k();
select is(pg_temp.current(), false, 'a guidance section whose item a newer one superseded: not current');
update grant_knowledge_items set superseded_by = null where id = pg_temp.k();
select pg_temp.restore();
select is(pg_temp.current(), true, 'the item in force again: current');
-- sync S3c: from 00:00 to 10:00 UTC the client's day at UTC+14 is the database's day, so the licence that ended the day before has ended for
-- Phase 3's text guard too (current_date, 20261124100033), which clears the item's section text; the text is put back after
create temp table k_text as select id, text from grant_knowledge_sections where item_id = pg_temp.k();
update clients set timezone = 'Pacific/Kiritimati' where id = (select client_id from grant_applications where id = (select app from fx));
update grant_knowledge_items set licence_expires_on = (now() at time zone 'Pacific/Kiritimati')::date where id = pg_temp.k();
select is(pg_temp.current(), true, 'a licence that ends on the client''s day (UTC+14): still in term');
update grant_knowledge_items set licence_expires_on = (now() at time zone 'Pacific/Kiritimati')::date - 1 where id = pg_temp.k();
select is(pg_temp.current(), false, 'a licence that ended the day before the client''s day: not current');
update grant_knowledge_items set licence_expires_on = null where id = pg_temp.k();
update grant_knowledge_sections s set text = t.text from k_text t where s.id = t.id and s.text is distinct from t.text;
update grant_knowledge_versions set text_stored = true where item_id = pg_temp.k() and not text_stored;
update clients set timezone = 'UTC' where id = (select client_id from grant_applications where id = (select app from fx));
select is(pg_temp.current(), true, 'every row as it was: current');

-- the take's check hashes a section's text as the builder sends it: none where the licence withholds it (found on the live packet)
update grant_knowledge_items set max_quote_words = 0 where id = pg_temp.k();
select is(pg_temp.check(pk.j), 'GR100 refs section:' || x.s1 || ',section:' || x.s2, 'a section whose licence withholds its text, sent with its text')
from pk, fx x;
select is(pg_temp.check(jsonb_set(jsonb_set(pk.j, '{packet,guidance,examples,0,text}', 'null'), '{packet,guidance,sections,0,text}', 'null')), 'ok',
  'the same sections as the builder sends them, with no text') from pk;
update grant_knowledge_items set max_quote_words = null where id = pg_temp.k();

-- ---------------------------------------------------------------- Task 26b fix round 1 (rulings T26b-a, T26b-c; review I1, I2, M1 to M3)

select pg_temp.restore();
select is(pg_temp.current(), true, 'fix round 1: every row as it was written: current');
-- T26b-a: the five blocks of Phase 3's packetIsCurrent the versions do not show, each false, then put back
select set_config('app.grants_seed', 'on', true);
update grant_opportunities set source_status = 'closed' where id = pg_temp.g();
select is(pg_temp.current(), false, 'T26b-a: the funder closed the grant (Phase 3''s grant_closed)');
update grant_opportunities set source_status = 'posted' where id = pg_temp.g();
select pg_temp.restore();
update grant_applications set stage = 'strategy_in_progress' where id = (select app from fx);
select is(pg_temp.current(), false, 'T26b-a: the application moved back to strategy work, so its approved brief is not in force');
update grant_applications set stage = 'strategy_approval' where id = (select app from fx);
update grant_strategy_briefs set recommendation = 'investigate' where id = (select brief from fx);
select is(pg_temp.current(), false, 'T26b-a: the brief''s recommendation is not Proceed');
update grant_strategy_briefs set recommendation = 'proceed' where id = (select brief from fx);
update grant_strategy_briefs set test_data = true where id = (select brief from fx);
select is(pg_temp.current(), false, 'T26b-a: the brief is test data');
update grant_strategy_briefs set test_data = false where id = (select brief from fx);
insert into grant_settings (agency_id, service_expense_types) select agency, '{software}' from fx
  on conflict (agency_id) do update set service_expense_types = excluded.service_expense_types;
insert into grant_program_details (opportunity_id, eligible_expense_types) values (pg_temp.g(), '{software}');
select pg_temp.restore(); -- the services change made the brief stale (T47-b): put it back to reach the disclosure
select is(pg_temp.current(), false, 'T26b-a: the grant may cover the agency''s services and the disclosure has no second review');
update grant_settings set service_expense_types = '{}' where agency_id = (select agency from fx);
delete from grant_program_details where opportunity_id = pg_temp.g();
select pg_temp.restore();
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status)
  select client_id, workspace_id, application_id, opportunity_id, 2, 'building' from grant_strategy_briefs where id = (select brief from fx);
select is(pg_temp.current(), false, 'a newer brief being built: the guide''s brief is the one building (Phase 3''s brief_missing)');
delete from grant_strategy_briefs where application_id = (select app from fx) and version = 2;
select set_config('app.grants_seed', 'off', true);
select pg_temp.restore();
select is(pg_temp.current(), true, 'T26b-a: every block put back: current');

-- I1: the words the input may quote from a guidance section are the words its licence allows now
update grant_knowledge_items set max_quote_words = 7 where id = pg_temp.k();
select is(pg_temp.current(), false, 'I1: a guidance section''s licence now allows other words than the input holds: not current');
update grant_knowledge_items set max_quote_words = null where id = pg_temp.k();
select is(pg_temp.current(), true, 'I1: the licence as it was: current');

-- M1: a new fresh disclosure rule whose wording its source withholds (text null) changes the rules the input must list
insert into grant_knowledge_items (scope, opportunity_id, owner_agency_id, doc_type, title, source_url, licence_status, licence_scope, licence_basis, evidence_label,
                                   reviewed_by, data_origin, retrieved_from)
  select 'program', pg_temp.g(), x.agency, 'nofo', 'Store-only notice', 'https://grants.gov/p4-live/store-only', 'licensed', '{store}', 'Recorded for the test',
         'verified', '11111111-1111-1111-1111-111111111111', 'live', 'https://grants.gov' from fx x;
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text, recorded_by, approved_by, approved_at)
  select pg_temp.g(), x.agency, 'disclosure_encouraged', (select id from grant_knowledge_items where title = 'Store-only notice'), x.s1,
         'Only small businesses located in the United States may apply.', 'https://grants.gov/p4-live/store-only', 'Say which tools helped.',
         '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', now() from fx x;
create temp table withheld as select id from grant_ai_use_rules where opportunity_id = pg_temp.g() and rule = 'disclosure_encouraged';
select is(pg_temp.current_as('{packet,aiUse}', jsonb_build_object('rule', 'disclosure_encouraged', 'ruleId', w.id, 'citation', null, 'scope', 'full_drafting',
            'disclosureText', null, 'disclosures', '[]'::jsonb)), false, 'M1: a fresh rule the input does not list, its wording withheld: not current') from withheld w;
select is(pg_temp.current_as('{packet,aiUse}', jsonb_build_object('rule', 'disclosure_encouraged', 'ruleId', w.id, 'citation', null, 'scope', 'full_drafting',
            'disclosureText', null, 'disclosures', jsonb_build_array(jsonb_build_object('ruleId', w.id)))), true, 'M1: the input that lists it: current') from withheld w;

-- M2: the flags' disclosure_rule_ids through one helper; missing or malformed, the answer is not current
select is(array[private.grant_writer_disclosure_rule_ids('{"disclosure_rule_ids": [3, 12]}')::text, private.grant_writer_disclosure_rule_ids('{"disclosure_rule_ids": []}')::text,
                private.grant_writer_disclosure_rule_ids('{}')::text, private.grant_writer_disclosure_rule_ids('{"disclosure_rule_ids": ["3"]}')::text,
                private.grant_writer_disclosure_rule_ids('{"disclosure_rule_ids": [1.5]}')::text, private.grant_writer_disclosure_rule_ids(null)::text],
  array['{3,12}', '{}', null, null, null, null], 'M2: the fresh disclosure rules read from the flags; null when the list is missing or malformed');
select is(array[private.grant_writer_research_current(x.app, i.packet, public.grant_packet_flags(x.app)),
                private.grant_writer_research_current(x.app, i.packet, public.grant_packet_flags(x.app) - 'disclosure_rule_ids')],
  array[true, false], 'M2: the same input, with the flags whole and without their disclosure rules') from fx x
  join grant_writer_inputs i on i.application_id = x.app and i.superseded_at is null;
delete from grant_ai_use_rules where id = (select id from withheld);
delete from grant_knowledge_items where title = 'Store-only notice';
select pg_temp.restore();

-- I2, M3: how often the packet's flags are computed, counted by a stand-in that calls Phase 3's own (rolled back, like every row here)
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text, recorded_by, approved_by, approved_at)
  select pg_temp.g(), x.agency, 'prohibited', pg_temp.k(), x.s1, 'Only small businesses located in the United States may apply.', 'https://grants.gov/p4-live/nofo',
         null, '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', now()
  from fx x, generate_series(1, 3);
alter function public.grant_packet_flags(bigint) rename to grant_packet_flags_counted;
create function public.grant_packet_flags(p_application_id bigint) returns jsonb language plpgsql volatile set search_path = '' as $$
begin
  perform set_config('test.flag_calls', (coalesce(nullif(current_setting('test.flag_calls', true), ''), '0')::int + 1)::text, true);
  return public.grant_packet_flags_counted(p_application_id);
end $$;
create function pg_temp.flag_calls(p_input bigint) returns int language plpgsql as $$
begin
  perform set_config('test.flag_calls', '0', true);
  perform private.grant_writer_input_current(p_input);
  return current_setting('test.flag_calls')::int;
end $$;
select is(pg_temp.flag_calls((select max(id) from grant_writer_inputs where origin = 'phase3')), 1,
  'I2: one currency call computes the packet''s flags once, with three AI-use rules recorded');
select is(pg_temp.flag_calls((select id from grant_writer_inputs where origin = 'fixture')), 0, 'M3: a fixture input''s currency computes no flags');
drop function public.grant_packet_flags(bigint);
alter function public.grant_packet_flags_counted(bigint) rename to grant_packet_flags;
delete from grant_ai_use_rules where opportunity_id = pg_temp.g() and rule = 'prohibited';

-- the refs walk: an example with no section is no ref (refsOf skips it too)
select is(array(select r.ref_key from private.grant_writer_refs_of(jsonb_set(pk.j, '{packet,guidance,examples,0,sectionId}', 'null')) r),
          array(select r.ref_key from private.grant_writer_refs_of(pk.j) r where r.ref_key <> 'section:' || x.s2),
  'the refs walk leaves out an example with no section, and nothing else') from pk, fx x;
select is((select count(*) from private.grant_writer_refs_of(jsonb_set(pk.j, '{packet,guidance,examples,0,sectionId}', 'null')) r where r.ref_key is null), 0::bigint,
  'and gives no ref without a key') from pk;

-- ---------------------------------------------------------------- Task 26c: the currency check at every save (rulings S3-d, S3-h)

-- Two fresh disclosure rules on g, the second's wording cut to its licence's five words (ruling S3-h), so the gate allows drafting with a
-- disclosure. The research with both is taken through the take, the writing started on it as staff, and one section planned (as the
-- database owner) with an answered write run. Each wired function then refuses (GR101 hint versions) while a fact edit leaves the research
-- not current, and passes once a person approves the brief again.
select pg_temp.restore();
insert into grant_knowledge_items (scope, opportunity_id, owner_agency_id, doc_type, title, source_url, licence_status, licence_scope, licence_basis, max_quote_words,
                                   evidence_label, reviewed_by, data_origin, retrieved_from)
  select 'program', pg_temp.g(), x.agency, 'nofo', 'Licensed funder notice', 'https://grants.gov/p4-live/licensed-notice', 'licensed',
         '{store,quote,summarize,model_processing}', 'Recorded for the test', 5, 'verified', '11111111-1111-1111-1111-111111111111', 'live', 'https://grants.gov'
  from fx x;
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text, recorded_by, approved_by, approved_at)
  select pg_temp.g(), x.agency, v.rule, case when v.licensed then (select id from grant_knowledge_items where title = 'Licensed funder notice') else pg_temp.k() end,
         x.s1, 'Only small businesses located in the United States may apply.', 'https://grants.gov/p4-live/nofo', v.t,
         '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', now()
  from fx x, (values ('disclosure_required', false, 'Say which software helped write the application.'),
                     ('disclosure_encouraged', true, 'Name each software tool in the budget justification as well, with its maker.')) v (rule, licensed, t);
create temp table live26 as
  select jsonb_set(pk.j, '{packet,aiUse}', jsonb_build_object('rule', 'disclosure_required', 'ruleId', r.required, 'citation', null, 'scope', 'full_drafting',
           'disclosureText', e'Say which software helped write the application.\n\nName each software tool in…',
           'disclosures', jsonb_build_array(jsonb_build_object('ruleId', r.required), jsonb_build_object('ruleId', r.encouraged)))) as j
  from pk, (select (select id from grant_ai_use_rules where rule = 'disclosure_required' and opportunity_id = pg_temp.g()) as required,
                   (select id from grant_ai_use_rules where rule = 'disclosure_encouraged' and opportunity_id = pg_temp.g()) as encouraged) r;
grant select on live26 to service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
select is(pg_temp.take(j), 'ok', '26c: the research with two fresh disclosure rules, one cut to its licence, is taken') from live26;
reset role;
select is(pg_temp.current(), true, '26c: and it is current (S3-h: the join of both wordings, the second cut)');

-- the writing, its one section and an answered write run
create temp table w26 (proposal bigint, section bigint, run bigint, covers jsonb, manifest jsonb);
grant select, insert on w26 to authenticated, service_role;
set local role authenticated;
select set_config('request.jwt.claims', current_setting('test.claims'), true);
insert into w26 (proposal) select grant_writing_start(app) from fx;
reset role;
update grant_proposals set plan_confirmed_at = now(), plan_confirmed_by = '44444444-4444-4444-4444-444444444444', plan_hash = repeat('d', 64)
where id = (select proposal from w26);
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys, write_requested_by, write_requested_at)
  select p.client_id, p.workspace_id, p.id, 1, 'narrative', 'Narrative', array['item:' || x.item], '44444444-4444-4444-4444-444444444444', now()
  from grant_proposals p, fx x where p.id = (select proposal from w26);
update w26 set section = (select s.id from grant_proposal_sections s where s.proposal_id = w26.proposal);
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, workflow, prompt_version, outcome)
  select p.client_id, p.workspace_id, p.application_id, p.id, w.section, 'section_write', 'write-1', 'ok' from grant_proposals p join w26 w on w.proposal = p.id;
update w26 set run = (select r.id from grant_writing_runs r where r.section_id = w26.section);
-- what a call is refused with: its SQLSTATE and its hint, or none
create function pg_temp.refusal(p_sql text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  return 'none';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || ' ' || coalesce(nullif(v_hint, ''), 'no hint');
end $$;
grant execute on function pg_temp.refusal(text) to authenticated, service_role;
-- a fact the research used edited (Phase 3's trigger marks the brief stale and clears the assessment shown), and put back as a person who
-- approves the brief again would
create function pg_temp.fact_edited(p_on boolean) returns void language sql as $$
  update public.grant_facts set claim = case when p_on then 'Legal name: Live Test Holdings LLC' else 'Legal name: Live Test LLC' end where id = (select fact from fx);
  update public.grant_strategy_briefs set status = 'approved', stale_reason = null where id = (select brief from fx) and not p_on;
  update public.grant_applications set latest_assessment_id = (select assess from fx) where id = (select app from fx) and not p_on;
$$;
create function pg_temp.save_model() returns text language sql as $$
  select pg_temp.refusal(format($q$select grant_section_version_save_model(%s, '{"paragraphs": [{"sentences": [{"id": 1, "text": "This section sets out the work.",
    "kind": "framing", "cites": []}]}]}', 'draft', %s, null, '[]', 0)$q$, w.section, w.run)) from w26 w
$$;
grant execute on function pg_temp.save_model() to service_role;

-- the model save (ruling S3-d)
select pg_temp.fact_edited(true);
select is(pg_temp.current(), false, '26c: a fact the research used was edited: not current');
set local role service_role;
select is(pg_temp.save_model(), 'GR101 versions', '26c: the model save refuses research a fact edit left not current (S3-d)');
reset role;
select pg_temp.fact_edited(false);
set local role service_role;
select is(pg_temp.save_model(), 'none', '26c: on current research the model save writes the draft');
reset role;

-- the move to internal review
select set_config('request.jwt.claims', current_setting('test.claims'), true);
select pg_temp.fact_edited(true);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_writing_stage_move(%s, %L, null)', app, 'internal_review')), 'GR101 versions',
  '26c: the move to internal review refuses research a fact edit left not current') from fx;
reset role;
select pg_temp.fact_edited(false);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_writing_stage_move(%s, %L, null)', app, 'internal_review')), 'none',
  '26c: on current research it moves to internal review') from fx;
reset role;

-- the release (ruling S3-h): a finished review round over the current text, the owner's waiver of every point, and a client package made
-- and stored; the release's checks compare the research's currency, not the gate rule's own wording, so the two-rule research passes
insert into grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope, status, open_critical_major, done_at)
  select p.client_id, p.workspace_id, p.id, 1, p.input_id, private.grant_proposal_versions(p.id), private.grant_versions_hash(private.grant_proposal_versions(p.id)),
         'full_drafting', 'done', 0, now()
  from grant_proposals p where p.id = (select proposal from w26);
update w26 set covers = to_jsonb(private.grant_writer_points(proposal));
select set_config('request.jwt.claims', jsonb_build_object('sub', '11111111-1111-1111-1111-111111111111', 'session_id', '11111111-1111-1111-1111-111111111111',
                                                           'aal', 'aal2')::text, true);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_writer_signoff_add(%s, %L::jsonb)', w.proposal, jsonb_build_object('kind', 'professional_waived',
            'personName', 'Olive Owner', 'personRole', 'Owner', 'covers', w.covers, 'note', 'Checked each listed point against the text.'))), 'none',
  '26c: the owner waives every point (' || (select string_agg(e, ', ') from jsonb_array_elements_text(w.covers) e) || ')') from w26 w;
reset role;
-- the package's manifest, as buildExport's caller writes it, worked out as the database owner
update w26 set manifest = jsonb_build_object('purpose', 'client_package', 'format', 'zip', 'proposalId', p.id, 'inputId', p.input_id,
    'versionIds', to_jsonb(private.grant_proposal_versions(p.id)), 'budgetId', null,
    'signoffIds', (select coalesce(jsonb_agg(s.id order by s.id), '[]') from private.grant_writer_signoffs_counting(p.id) s), 'dataOrigin', 'live',
    'createdAt', '2026-11-23T15:00:00.000Z', 'rendererVersion', 'grants-export-1')
from grant_proposals p where p.id = w26.proposal;
create temp table pkg (id bigint);
create temp table vlt (id bigint);
grant select, insert on pkg, vlt to authenticated, service_role;
set local role authenticated;
select is(pg_temp.refusal(format('insert into pkg select grant_export_create(%s, %L::jsonb, %L)', w.proposal, w.manifest, repeat('e', 64))), 'none',
  '26c: the client package is made: the release''s checks pass on research with two fresh disclosure rules, one cut (S3-h)') from w26 w;
reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
insert into vlt select b.id from public.grant_export_store_begin((select id from pkg), repeat('e', 64), 100, '\x01', 'v1') b;
select public.grant_export_store((select id from pkg), (select id from vlt));
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', '11111111-1111-1111-1111-111111111111', 'session_id', '11111111-1111-1111-1111-111111111111',
                                                           'aal', 'aal2')::text, true);
select pg_temp.fact_edited(true);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_writing_stage_move(%s, %L, %L, %s)', app, 'client_review', 'Released after the review', (select id from pkg))),
  'GR101 versions', '26c: the release refuses research a fact edit left not current') from fx;
reset role;
select pg_temp.fact_edited(false);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_writing_stage_move(%s, %L, %L, %s)', app, 'client_review', 'Released after the review', (select id from pkg))),
  'none', '26c: on current research, two fresh disclosure rules and one cut, the release passes (S3-h)') from fx;
reset role;
select is((select stage from grant_applications where id = (select app from fx)), 'client_review', '26c: the application is at client review');

-- Task 26c fix round 1 (review I1, and the sweep of every caller of private.grant_ai_drafting_require): the other saves of model-written
-- text, and the request and the restore that refused only research a newer input replaced, refuse research that is no longer current
-- (GR101 hint versions). Back at drafting (the client asked for changes), each runs while a fact edit leaves the research not current, then
-- once the brief is approved again.
select set_config('request.jwt.claims', current_setting('test.claims'), true);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_writing_stage_move(%s, %L, %L)', app, 'drafting', 'The client asked for a shorter narrative.')), 'none',
  '26c fix round 1: the client asks for changes, and the writing is back at drafting') from fx;
reset role;
-- a budget, an answered budget run, and a model finding of the round on the section's one sentence (as the database owner)
insert into grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods)
  select client_id, workspace_id, id, 1, input_id, 1 from grant_proposals where id = (select proposal from w26);
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, workflow, prompt_version, outcome)
  select client_id, workspace_id, application_id, id, 'budget', 'budget-1', 'ok' from grant_proposals where id = (select proposal from w26);
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, review_id, workflow, prompt_version, outcome)
  select r.client_id, r.workspace_id, p.application_id, p.id, r.id, 'review', 'review-1', 'ok'
  from grant_reviews r join grant_proposals p on p.id = r.proposal_id where p.id = (select proposal from w26);
insert into grant_review_findings (client_id, workspace_id, review_id, severity, kind, section_id, sentence_ids, text, advice, suggested_text, origin, run_id)
  select r.client_id, r.workspace_id, r.id, 'minor', 'clarity', w.section, '{1}', 'The opening does not name the work.', 'Say what the work is.',
         'This section sets out the rural broadband work.', 'model', (select x.id from grant_writing_runs x where x.review_id = r.id)
  from grant_reviews r join w26 w on w.proposal = r.proposal_id;
create temp table x26 as
  select (select b.id from grant_budgets b where b.proposal_id = w.proposal) as budget,
         (select r.id from grant_writing_runs r where r.proposal_id = w.proposal and r.workflow = 'budget') as budget_run,
         (select f.id from grant_review_findings f join grant_reviews r on r.id = f.review_id where r.proposal_id = w.proposal and f.origin = 'model') as finding,
         (select min(v.id) from grant_section_versions v where v.section_id = w.section) as first_version, w.section
  from w26 w;
grant select on x26 to authenticated, service_role;

-- the budget's model request (staff)
select pg_temp.fact_edited(true);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_budget_proposal_request(%s)', budget)), 'GR101 versions',
  '26c fix round 1: the budget''s model request refuses research a fact edit left not current') from x26;
reset role;
select pg_temp.fact_edited(false);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_budget_proposal_request(%s)', budget)), 'none', '26c fix round 1: on current research it is queued') from x26;
reset role;
-- the budget's model save (the build_budget job, the service role)
create function pg_temp.budget_save() returns text language sql as $$
  select pg_temp.refusal(format('select grant_budget_proposal_save(%s, %L::jsonb, %s)', x.budget,
    '[{"category": "personnel", "period": 1, "description": "Project lead", "quantityUnit": null, "justification": null, "amountFrom": "client_to_provide", "links": []}]',
    x.budget_run)) from x26 x
$$;
grant execute on function pg_temp.budget_save() to service_role;
select pg_temp.fact_edited(true);
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
select is(pg_temp.budget_save(), 'GR101 versions', '26c fix round 1 (I1): the budget''s model save refuses research a fact edit left not current');
reset role;
select pg_temp.fact_edited(false);
set local role service_role;
select is(pg_temp.budget_save(), 'none', '26c fix round 1 (I1): on current research it saves the proposed lines');
reset role;
-- "Use this wording" (staff)
select set_config('request.jwt.claims', current_setting('test.claims'), true);
select pg_temp.fact_edited(true);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_finding_apply(%s, %L::jsonb)', finding, '[]')), 'GR101 versions',
  '26c fix round 1 (I1): "Use this wording" refuses research a fact edit left not current') from x26;
reset role;
select pg_temp.fact_edited(false);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_finding_apply(%s, %L::jsonb)', finding, '[]')), 'none',
  '26c fix round 1 (I1): on current research it saves the model''s wording') from x26;
reset role;
-- going back to an earlier version (staff; the shared version write's restore, T12-d)
select pg_temp.fact_edited(true);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_section_version_save(%s, null, %L, %s, %L::jsonb)', section, 'revert', first_version, '[]')), 'GR101 versions',
  '26c fix round 1: a restore refuses research a fact edit left not current') from x26;
reset role;
select pg_temp.fact_edited(false);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_section_version_save(%s, null, %L, %s, %L::jsonb)', section, 'revert', first_version, '[]')), 'none',
  '26c fix round 1: on current research it restores the version') from x26;
reset role;

-- Delta review M3 (20261124100550): the review's and the plan notes' model saves and the three approvals ask the SQL twin too. Each runs
-- while a fact edit leaves the research not current (GR101 hint versions), then once the brief is approved again. Rows they need, as the
-- database owner: the budget's line given an amount from a staff entry, inside the grant's range; a running round 2 waiting for the
-- section's result with its answered run; an answered plan run of the section; the points an owner's waiver covers now.
update grant_budget_lines set quantity_hundredths = 100, unit_cost_cents = 2000000, basis_kind = 'staff_entry' where budget_id = (select budget from x26);
insert into grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope, status)
  select p.client_id, p.workspace_id, p.id, 2, p.input_id, private.grant_proposal_versions(p.id), private.grant_versions_hash(private.grant_proposal_versions(p.id)),
         'full_drafting', 'running'
  from grant_proposals p where p.id = (select proposal from w26);
insert into grant_review_criteria (client_id, workspace_id, review_id, section_id)
  select r.client_id, r.workspace_id, r.id, w.section from grant_reviews r join w26 w on w.proposal = r.proposal_id where r.round_no = 2;
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, review_id, section_id, workflow, prompt_version, outcome)
  select r.client_id, r.workspace_id, p.application_id, p.id, r.id, w.section, 'review', 'review-1', 'ok'
  from grant_reviews r join grant_proposals p on p.id = r.proposal_id join w26 w on w.proposal = p.id where r.round_no = 2;
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, workflow, prompt_version, outcome)
  select p.client_id, p.workspace_id, p.application_id, p.id, w.section, 'plan', 'plan-1', 'ok' from grant_proposals p join w26 w on w.proposal = p.id;
create temp table d37 as
  select (select r.id from grant_reviews r where r.proposal_id = w.proposal and r.round_no = 2) as round,
         (select x.id from grant_writing_runs x join grant_reviews r on r.id = x.review_id where r.proposal_id = w.proposal and r.round_no = 2) as review_run,
         (select x.id from grant_writing_runs x where x.section_id = w.section and x.workflow = 'plan') as plan_run,
         (select l.id from grant_budget_lines l where l.budget_id = (select budget from x26)) as line,
         to_jsonb(private.grant_writer_points(w.proposal)) as covers, w.proposal, w.section
  from w26 w;
grant select on d37 to authenticated, service_role;
create function pg_temp.d37_review_save() returns text language sql as $$
  select pg_temp.refusal(format('select grant_review_save(%s, %L::jsonb)', d.round, jsonb_build_object('criterionRefKey', null, 'sectionId', d.section,
    'weightPoints', null, 'level', 'meets', 'reason', 'The section answers its instruction.', 'runId', d.review_run, 'findings', '[]'::jsonb))) from d37 d
$$;
create function pg_temp.d37_notes_save() returns text language sql as $$
  select pg_temp.refusal(format('select grant_plan_notes_save(%s, %L::jsonb, %s)', d.section,
    '{"purpose": "Set out the work.", "answers": [], "evidence": [], "carry": [], "gaps": [], "questions": []}', d.plan_run)) from d37 d
$$;
grant execute on function pg_temp.d37_review_save(), pg_temp.d37_notes_save() to service_role;
create function pg_temp.d37_signoff() returns text language sql as $$
  select pg_temp.refusal(format('select grant_writer_signoff_add(%s, %L::jsonb)', d.proposal, jsonb_build_object('kind', 'professional_waived',
    'personName', 'Olive Owner', 'personRole', 'Owner', 'covers', d.covers, 'note', 'Checked each listed point against the text.'))) from d37 d
$$;
grant execute on function pg_temp.d37_signoff() to authenticated;

-- the review's model save and the plan notes' (the service role, for the review_proposal and write_outline jobs)
select pg_temp.fact_edited(true);
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
select is(pg_temp.d37_review_save(), 'GR101 versions', 'delta M3: the review''s model save refuses research a fact edit left not current');
select is(pg_temp.d37_notes_save(), 'GR101 versions', 'delta M3: the plan notes'' model save refuses research a fact edit left not current');
reset role;
select pg_temp.fact_edited(false);
set local role service_role;
select is(pg_temp.d37_review_save(), 'none', 'delta M3: on current research the review''s result is saved');
select is(pg_temp.d37_notes_save(), 'none', 'delta M3: on current research the plan notes are saved');
reset role;
-- confirming the plan and the budget (staff)
select set_config('request.jwt.claims', current_setting('test.claims'), true);
select pg_temp.fact_edited(true);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_plan_confirm(%s)', proposal)), 'GR101 versions',
  'delta M3: confirming the plan refuses research a fact edit left not current') from d37;
select is(pg_temp.refusal(format('select grant_budget_confirm(%s, %L::jsonb)', x.budget, jsonb_build_array(jsonb_build_object('lineId', d.line,
            'note', 'The budget justification explains it.')))), 'GR101 versions', 'delta M3: confirming the budget refuses research a fact edit left not current')
  from x26 x, d37 d;
reset role;
select pg_temp.fact_edited(false);
set local role authenticated;
select is(pg_temp.refusal(format('select grant_plan_confirm(%s)', proposal)), 'none', 'delta M3: on current research the plan is confirmed') from d37;
select is(pg_temp.refusal(format('select grant_budget_confirm(%s, %L::jsonb)', x.budget, jsonb_build_array(jsonb_build_object('lineId', d.line,
            'note', 'The budget justification explains it.')))), 'none', 'delta M3: on current research the budget is confirmed') from x26 x, d37 d;
reset role;
-- an owner's waiver (a sign-off)
select set_config('request.jwt.claims', jsonb_build_object('sub', '11111111-1111-1111-1111-111111111111', 'session_id', '11111111-1111-1111-1111-111111111111',
                                                           'aal', 'aal2')::text, true);
select pg_temp.fact_edited(true);
set local role authenticated;
select is(pg_temp.d37_signoff(), 'GR101 versions', 'delta M3: a sign-off refuses research a fact edit left not current');
reset role;
select pg_temp.fact_edited(false);
set local role authenticated;
select is(pg_temp.d37_signoff(), 'none', 'delta M3: on current research the owner''s waiver is recorded');
reset role;


select * from finish();
rollback;
