begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(24);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the public records and the queue too (agencies' delete takes only their own), under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
  delete from public.grant_knowledge_items;
  delete from public.grant_jobs;
end $$;

-- Grant Phase 5 bridge B1 (spec 2026-11-24 B1-a to B1-g): checklist items from the funder's approved research. Fixtures (superuser; rolled
-- back): agency 1: O owner, S1 staff on Wx, U staff of the agency on no workspace; client F, company Xylo Farms (Wx). Agency 2: O2 owner.
-- Grants: g-live (live research approved by agency 1), g-none (no research), g-unapp (research nobody approved), g-sim (a live grant whose
-- approved research is simulated), g-fix (a test grant with approved test research). The NOFO is an https page; a second page (a playbook) has no web
-- address, so its rule cannot meet the citation check.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
  (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
          ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
  on v.n = a.name;
insert into clients (agency_id, name, pack_key) select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555')) v (u) where c.name = 'F';
insert into companies (client_id, name) select id, 'Xylo Farms' from clients where name = 'F';
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name = 'Xylo Farms';
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '44444444-4444-4444-4444-444444444444' from grant_workspaces;

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  select 'grants_gov', v.s, 'live', 'https://api.grants.gov', 'Grant ' || v.s, 'https://grants.gov/search-results-detail/' || v.s, 'posted', 'h-' || v.s
  from (values ('g-live'), ('g-none'), ('g-unapp'), ('g-sim')) v (s);
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'g-fix', 'fixture', 'tests', 'TEST DATA: Grant g-fix', 'https://grants.gov/search-results-detail/g-fix', 'posted', 'h-g-fix');
select set_config('app.grants_seed', '', true);
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'eligibility_review' from grant_workspaces w cross join grant_opportunities o;

insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', o.id, v.doc, v.title, v.url, 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://grants.gov'
  from (values ('NOFO', 'https://grants.gov/g-live/nofo', 'nofo'), ('Plain page', null, 'playbook')) v (title, url, doc)
  cross join grant_opportunities o where o.source_id = 'g-live';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, repeat('a', 64), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items;
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Submission', 0, 29, repeat('b', 64), 'Attach every listed document.' from grant_knowledge_versions v;

create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$
  select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.app(p_grant text) returns bigint language sql security definer as $$
  select id from public.grant_applications where opportunity_id = pg_temp.grant_id(p_grant) $$;
create function pg_temp.section(p_title text) returns bigint language sql security definer as $$
  select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = p_title $$;
create function pg_temp.profile(p_grant text) returns bigint language sql security definer as $$
  select id from public.grant_funder_profiles where opportunity_id = pg_temp.grant_id(p_grant) $$;
create function pg_temp.rule(p_grant text, p_position int) returns bigint language sql security definer as $$
  select id from public.grant_profile_items where profile_id = pg_temp.profile(p_grant) and position = p_position $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.grant_id(text), pg_temp.app(text), pg_temp.rule(text, int), pg_temp.as_user(text) to authenticated;

select set_config('app.grants_seed', 'on', true);
insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  select pg_temp.grant_id(v.g), 1, 'ready', repeat(v.h, 64), '{}', v.origin
  from (values ('g-live', 'c', 'live'), ('g-unapp', 'd', 'live'), ('g-sim', 'e', 'simulated'), ('g-fix', 'f', 'fixture')) v (g, h, origin);
select set_config('app.grants_seed', '', true);
-- g-live's rules: 0 to 3 become items; 4 (a page limit) and 5 (a format) are rules about the writing; 6 has a blank quote; 7 cites the page with no
-- page; 8 the agency removed in its review; 9 is not an official requirement
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, value)
  select pg_temp.profile('g-live'), v.pos, 'extract', 'submission_rule', 'official_requirement', v.text, pg_temp.section(v.page), v.quote, 0, 1, v.value::jsonb
  from (values
    (0, 'Attach a project budget for the whole award period.', 'NOFO', 'Attach a project budget.', '{"kind": "attachment", "name": "Project budget", "doc_kind": "project_budget"}'),
    (1, repeat('Attach letters of support from partners. ', 6), 'NOFO', 'Attach letters of support.', '{"kind": "attachment", "name": " ", "doc_kind": "support_letter"}'),
    (2, 'Attach a business plan.', 'NOFO', 'Attach a business plan.', '{"kind": "attachment", "name": "Business plan", "doc_kind": "business_plan"}'),
    (3, 'Register in SAM.gov before applying.', 'NOFO', 'Applicants must be registered in SAM.gov.', '{"kind": "registration", "name": "SAM.gov registration"}'),
    (4, 'The narrative is 10 pages at most.', 'NOFO', 'The narrative may not exceed 10 pages.', '{"kind": "page_limit", "number": 10, "unit": "pages"}'),
    (5, 'Use a PDF file.', 'NOFO', 'Submit a PDF.', '{"kind": "format", "name": "PDF"}'),
    (6, 'Attach a map.', 'NOFO', ' ', '{"kind": "attachment", "name": "Map", "doc_kind": "other"}'),
    (7, 'Attach a photo.', 'Plain page', 'Attach a photo.', '{"kind": "attachment", "name": "Photo", "doc_kind": "other"}'),
    (8, 'Attach a resume.', 'NOFO', 'Attach a resume.', '{"kind": "attachment", "name": "Resume", "doc_kind": "other"}')
  ) v (pos, text, page, quote, value);
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text)
  values (pg_temp.profile('g-live'), 9, 'code', 'submission_rule', 'missing_evidence', 'No other attachment is named.');
-- the test research holds one attachment rule each
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, value)
  select pg_temp.profile(g), 0, 'extract', 'submission_rule', 'official_requirement', 'Attach a budget.', pg_temp.section('NOFO'), 'Attach a budget.', 0, 1,
         '{"kind": "attachment", "doc_kind": "project_budget"}'
  from unnest(array['g-sim', 'g-fix', 'g-unapp']) g;
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, removed_item_ids, licence_checked, reviewed_at, approved_at)
  select a.id, f.id, f.inputs_hash, case when f.id = pg_temp.profile('g-live') then array[pg_temp.rule('g-live', 8)] else '{}' end, true, now(), now()
  from grant_funder_profiles f cross join agencies a where a.name = 'agency-1' and f.id <> pg_temp.profile('g-unapp');

-- ---------------------------------------------------------------- reach and refusals

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select * from grant_package_research_items(pg_temp.app('g-live'))$$, '42501', null, 'another agency cannot read the candidates');
select throws_ok($$select grant_package_items_from_research(pg_temp.app('g-live'), array[pg_temp.rule('g-live', 0)])$$, '42501', null, 'nor add them');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select * from grant_package_research_items(pg_temp.app('g-live'))$$, '42501', null, 'nor can staff of the agency on no workspace');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select * from grant_package_research_items(pg_temp.app('g-none'))$$, 'GR520', null, 'a grant with no research: GR520');
select throws_ok($$select * from grant_package_research_items(pg_temp.app('g-unapp'))$$, 'GR520', null, 'research the agency did not approve: GR520');
select throws_ok($$select grant_package_items_from_research(pg_temp.app('g-unapp'), array[pg_temp.rule('g-unapp', 0)])$$, 'GR520', null,
  'and the writer refuses it too');
select throws_ok($$select * from grant_package_research_items(pg_temp.app('g-sim'))$$, 'GR521', null,
  'test research never feeds a live application: GR521');
select throws_ok($$select grant_package_items_from_research(pg_temp.app('g-sim'), array[pg_temp.rule('g-sim', 0)])$$, 'GR521', null, 'nor does the writer');

-- ---------------------------------------------------------------- the candidates (B1-a, B1-b)

select is((select array_agg(row(r.profile_item_id, r.title, r.kind, r.citation_url, r.citation_quote, r.added)::text)
           from grant_package_research_items(pg_temp.app('g-live')) r),
  array[row(pg_temp.rule('g-live', 0), 'Project budget', 'budget', 'https://grants.gov/g-live/nofo', 'Attach a project budget.', false)::text,
        row(pg_temp.rule('g-live', 1), left(btrim(repeat('Attach letters of support from partners. ', 6)), 200), 'letter', 'https://grants.gov/g-live/nofo',
            'Attach letters of support.', false)::text,
        row(pg_temp.rule('g-live', 2), 'Business plan', 'attachment', 'https://grants.gov/g-live/nofo', 'Attach a business plan.', false)::text,
        row(pg_temp.rule('g-live', 3), 'SAM.gov registration', 'registration', 'https://grants.gov/g-live/nofo', 'Applicants must be registered in SAM.gov.', false)::text],
  'only attachment and registration rules, with a quote and an https page, not removed in review; the kind map; the title from the name, else the text cut to 200');
select is((select char_length(title) from grant_package_research_items(pg_temp.app('g-live')) where profile_item_id = pg_temp.rule('g-live', 1)), 200,
  'a long text is cut to 200 characters');

-- ---------------------------------------------------------------- the writer (B1-d, B1-e, B1-g)

select is(grant_package_items_from_research(pg_temp.app('g-live'),
            array[pg_temp.rule('g-live', 0), pg_temp.rule('g-live', 1), pg_temp.rule('g-live', 2), pg_temp.rule('g-live', 3), pg_temp.rule('g-live', 4),
                  pg_temp.rule('g-live', 0), null]),
  4, 'assigned staff add the four candidates; a rule that is not one, a repeat and a null are skipped');
reset role;
select is((select array_agg(row(title, kind, required, source, citation_url, citation_quote, test_data, created_by)::text order by id)
           from grant_package_items where profile_item_id = pg_temp.rule('g-live', 0)),
  array[row('Project budget', 'budget', true, 'funder_research', 'https://grants.gov/g-live/nofo', 'Attach a project budget.', false,
            '44444444-4444-4444-4444-444444444444'::uuid)::text],
  'an item is built from the rule: required, funder_research, its page and quote, live data, the writer recorded');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select bool_and(added) from grant_package_research_items(pg_temp.app('g-live'))), true, 'the candidates now read as added');
select is(grant_package_items_from_research(pg_temp.app('g-live'), array[pg_temp.rule('g-live', 0), pg_temp.rule('g-live', 3)]), 0,
  'adding again adds nothing');
reset role;
select is((select count(*) from grant_package_items where application_id = pg_temp.app('g-live')), 4::bigint, 'each rule is on the checklist once');
select is((select array_agg(row(object_type, object_id, after)::text order by id) from audit_log where action = 'grant_package_item.import'),
  array[row('grant_application', pg_temp.app('g-live')::text, '{"added": 4}'::jsonb)::text, row('grant_application', pg_temp.app('g-live')::text, '{"added": 0}'::jsonb)::text],
  'audited once per call, with the count');

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(grant_package_items_from_research(pg_temp.app('g-fix'), array[pg_temp.rule('g-fix', 0)]), 1, 'an owner adds the test grant''s rule');
reset role;
select is((select row(test_data, title)::text from grant_package_items where application_id = pg_temp.app('g-fix')), row(true, 'Attach a budget.')::text,
  'an item of a test application is test data (and with no name, its title is the rule''s text)');

-- ---------------------------------------------------------------- the column's check and index (B1-d)

select throws_ok($$insert into grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, profile_item_id, test_data)
                   select client_id, workspace_id, id, 'Budget', 'budget', true, 'staff', pg_temp.rule('g-live', 0), false
                   from grant_applications where id = pg_temp.app('g-live')$$,
  '23514', null, 'only funder_research items carry a rule');
select throws_ok($$insert into grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, citation_url, citation_quote,
                                                    profile_item_id, test_data)
                   select client_id, workspace_id, id, 'Budget', 'budget', true, 'funder_research', 'https://grants.gov/x', 'Attach it.',
                          pg_temp.rule('g-live', 0), false
                   from grant_applications where id = pg_temp.app('g-live')$$,
  '23505', null, 'and each rule once per application');
delete from grant_profile_items where id = pg_temp.rule('g-live', 2);
select is((select count(*) from grant_package_items where application_id = pg_temp.app('g-live') and title = 'Business plan' and profile_item_id is null),
  1::bigint, 'a rule removed from the research keeps its item');

-- ---------------------------------------------------------------- an archived workspace

update grant_workspaces set status = 'archived';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_package_items_from_research(pg_temp.app('g-live'), array[pg_temp.rule('g-live', 0)])$$, 'GR014', null,
  'an archived workspace adds nothing');
select lives_ok($$select * from grant_package_research_items(pg_temp.app('g-live'))$$, 'but its candidates can still be read');
reset role;

select is(array[has_function_privilege('anon', 'public.grant_package_research_items(bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_package_items_from_research(bigint, bigint[])', 'execute'),
                has_function_privilege('authenticated', 'public.grant_package_research_items(bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_package_items_from_research(bigint, bigint[])', 'execute'),
                has_function_privilege('authenticated', 'private.grant_research_checklist(bigint)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_research_application(bigint)', 'execute')],
  array[false, false, true, true, false, false], 'members read and add; anonymous callers cannot; the private helpers are SQL''s only');

select * from finish();
rollback;
