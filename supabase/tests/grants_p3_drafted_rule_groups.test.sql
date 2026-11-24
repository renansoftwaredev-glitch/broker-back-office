begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_drafted_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(12);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- FR-7 (ruling FR-bg; WL2 on EPA-OLEM-OBLR-26-02): a list of who may apply drafts ONE any-of applicant rule, and a definition drafts none.
-- Fixtures (superuser; rolled back): agency A has AA (admin) and AS (staff, assigned to the funding client FA, which has an open application
-- on grant rg-pub). Its NOFO has two sections. Section A lists ten applicant types, one per bullet, each a code of its own, then a location
-- sentence ("Located in OH, PA") and one sentence naming two types (two statements, one quote). Section B starts at character 10,000 of the
-- document and is WL2's list in small: a definition of local government inside the first bullet, entries no code names, an intertribal
-- sentence inside a bullet's note, then the for-profit note and a consortium rule, both must-meet.
insert into auth.users (id) values ('b0000000-0000-0000-0000-000000000002'), ('b0000000-0000-0000-0000-000000000003');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('b0000000-0000-0000-0000-000000000002', 'admin'), ('b0000000-0000-0000-0000-000000000003', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, 'b0000000-0000-0000-0000-000000000003' from clients;
insert into companies (client_id, name) select id, 'K-FA' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, a.user_id from grant_workspaces w join client_assignments a on a.client_id = w.client_id;
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'rg-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A rule groups grant', 'official_url', 'https://grants.gov/search-results-detail/rg-pub',
  'source_status', 'posted', 'detail', true));
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w cross join grant_opportunities o where o.source_id = 'rg-pub';
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', id, 'nofo', 'RG NOFO', 'https://grants.gov/rg-pub/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://example.gov'
  from grant_opportunities where source_id = 'rg-pub';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live' from grant_knowledge_items where title = 'RG NOFO';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, t.n, t.heading, t.at, t.at + char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (values
    (1, 'Section A. Eligible Applicants', 0,
     'Only these types of organizations may apply: • State governments of the fifty States. • County governments within those States. '
     || '• City or township governments of any size. • Special district governments, such as water districts. '
     || '• Public and Indian housing authorities of any size. • Independent school districts of any kind. '
     || '• Public and State controlled institutions of higher education. • Federally recognized Indian Tribal governments of any size. '
     || '• Tribal organizations other than Federally recognized Tribal governments. • Nonprofits having a 501(c)(3) status with the IRS. '
     || 'Applicants must be located in Ohio or Pennsylvania to apply. Eligible applicants are States and counties of any size.'),
    (2, 'Section B. Who May Apply', 10000,
     'Only these types of organizations may apply. • General Purpose Unit of Local Government. Local government means a county, borough, '
     || 'municipality, city, town, township or parish. • Land Clearance Authority or another quasi-governmental entity of a local government. '
     || '• Federally recognized Indian Tribe other than in Alaska. (The exclusion of Tribes from Alaska is statutory. Intertribal Consortia, '
     || 'comprised of eligible Indian Tribes, are eligible for funding.) • Nonprofit organization described in section 501(c)(3) of the IRC. '
     || '• Qualified community development entity as defined in section 45D of the IRC. Note, for-profit organizations are ineligible to '
     || 'receive these grants. All members of an Intertribal consortium must authorize the application.')) t (n, heading, at, body)
  where i.title = 'RG NOFO';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'RG NOFO';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.profile() returns bigint language sql security definer as $$
  select f.id from public.grant_funder_profiles f join public.grant_opportunities o on o.id = f.opportunity_id where o.source_id = 'rg-pub' $$;
create function pg_temp.item(p_position int) returns bigint language sql security definer as $$
  select id from public.grant_profile_items where profile_id = pg_temp.profile() and position = p_position $$;
create function pg_temp.group_rule() returns bigint language sql security definer as $$
  select id from public.grant_requirements where origin = 'document_extract' and rule = '{"codes": ["07", "12", "25"]}' $$;
-- an eligibility statement quoting section p_n at its document offsets (the section's start plus the quote's place in its text)
create function pg_temp.req(p_pos int, p_n int, p_quote text, p_value jsonb) returns jsonb language sql security definer as $$
  select jsonb_build_object('position', p_pos, 'origin', 'extract', 'part', 'eligibility', 'claim_type', 'official_requirement', 'text', p_quote,
    'value', p_value, 'section_id', s.id, 'quote', p_quote, 'char_start', s.char_start + strpos(s.text, p_quote) - 1,
    'char_end', s.char_start + strpos(s.text, p_quote) - 1 + char_length(p_quote), 'page', 1, 'occurrences', 1, 'support', 'code')
  from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = 'RG NOFO' and s.section_no = p_n;
$$;
create function pg_temp.codes(variadic p text[]) returns jsonb language sql as $$
  select jsonb_build_object('kind', 'applicant_type', 'rule', jsonb_build_object('codes', to_jsonb(p))) $$;
grant execute on function pg_temp.as_user(text), pg_temp.profile(), pg_temp.item(int), pg_temp.group_rule() to authenticated, service_role;

set local role service_role;
select public.grant_profile_save(jsonb_build_object('opportunity_id', (select id from public.grant_opportunities where source_id = 'rg-pub'),
  'data_origin', 'live', 'sections_read', 2, 'sections_total', 2,
  'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'RG NOFO')),
  'client_id', (select id from public.clients where name = 'FA'), 'requested_by', 'b0000000-0000-0000-0000-000000000003',
  'items', jsonb_build_array(
    pg_temp.req(0, 1, 'State governments of the fifty States.', pg_temp.codes('00')),
    pg_temp.req(1, 1, 'County governments within those States.', pg_temp.codes('01')),
    pg_temp.req(2, 1, 'City or township governments of any size.', pg_temp.codes('02')),
    pg_temp.req(3, 1, 'Special district governments, such as water districts.', pg_temp.codes('04')),
    pg_temp.req(4, 1, 'Public and Indian housing authorities of any size.', pg_temp.codes('08')),
    pg_temp.req(5, 1, 'Independent school districts of any kind.', pg_temp.codes('05')),
    pg_temp.req(6, 1, 'Public and State controlled institutions of higher education.', pg_temp.codes('06')),
    pg_temp.req(7, 1, 'Federally recognized Indian Tribal governments of any size.', pg_temp.codes('07')),
    pg_temp.req(8, 1, 'Tribal organizations other than Federally recognized Tribal governments.', pg_temp.codes('11')),
    pg_temp.req(9, 1, 'Nonprofits having a 501(c)(3) status with the IRS.', pg_temp.codes('12')),
    pg_temp.req(10, 1, 'Applicants must be located in Ohio or Pennsylvania to apply.', '{"kind": "location", "rule": {"states": ["OH", "PA"]}}'),
    pg_temp.req(11, 1, 'Eligible applicants are States and counties of any size.', pg_temp.codes('00')),
    pg_temp.req(12, 1, 'Eligible applicants are States and counties of any size.', pg_temp.codes('01')),
    pg_temp.req(13, 2, 'Local government means a county, borough, municipality, city, town, township or parish.', pg_temp.codes('01', '02', '04', '05', '08')),
    pg_temp.req(14, 2, 'Land Clearance Authority or another quasi-governmental entity of a local government.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(15, 2, 'Federally recognized Indian Tribe other than in Alaska.', pg_temp.codes('07')),
    pg_temp.req(16, 2, 'Intertribal Consortia, comprised of eligible Indian Tribes, are eligible for funding.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(17, 2, 'Nonprofit organization described in section 501(c)(3) of the IRC.', pg_temp.codes('12')),
    pg_temp.req(18, 2, 'Qualified community development entity as defined in section 45D of the IRC.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(19, 2, 'Note, for-profit organizations are ineligible to receive these grants.', '{"kind": "for_profit", "rule": {"for_profit": false}}'),
    pg_temp.req(20, 2, 'All members of an Intertribal consortium must authorize the application.', '{"kind": "other", "rule": {}}'))));
reset role;

set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(), '{"licence_checked": true}')$$, 'staff save agency A''s review');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile())$$, 'an admin of agency A approves the research');
reset role;

-- ---------------------------------------------------------------- one any-of rule per list

select results_eq($$select i.position, q.kind, q.rule::text from grant_requirements q join grant_profile_items i on i.id = q.profile_item_id
                    where q.origin = 'document_extract' order by i.position$$,
  $$values (0, 'applicant_type'::text, '{"codes": ["00", "01", "02", "04", "05", "06", "07", "08", "11", "12"]}'::text),
           (10, 'location', '{"states": ["OH", "PA"]}'),
           (11, 'applicant_type', '{"codes": ["00", "01"]}'),
           (14, 'applicant_type', '{"codes": ["07", "12", "25"]}'),
           (19, 'for_profit', '{"for_profit": false}'),
           (20, 'other', '{}')$$,
  'a list of ten applicant types drafts one rule over all ten codes, a sentence naming two types one rule, and "Located in OH, PA" stays one rule; '
  || 'WL2''s list drafts one rule, with 25 for the types no code names, and the must-meet notes after it stay their own rules');
select is((select count(*)::int from grant_requirements q where q.origin = 'document_extract' and q.requirement_text like 'Local government means%'), 0,
  'a definition drafts no rule');
select is((select q.requirement_text from grant_requirements q where q.profile_item_id = pg_temp.item(0)),
  'State governments of the fifty States. • County governments within those States. • City or township governments of any size. '
  || '• Special district governments, such as water districts. • Public and Indian housing authorities of any size. '
  || '• Independent school districts of any kind. • Public and State controlled institutions of higher education. '
  || '• Federally recognized Indian Tribal governments of any size. • Tribal organizations other than Federally recognized Tribal governments. '
  || '• Nonprofits having a 501(c)(3) status with the IRS.',
  'the list''s rule quotes the funder''s words from its first entry to its last');
select is((select q.requirement_text from grant_requirements q where q.id = pg_temp.group_rule()),
  'Land Clearance Authority or another quasi-governmental entity of a local government. • Federally recognized Indian Tribe other than in '
  || 'Alaska. (The exclusion of Tribes from Alaska is statutory. Intertribal Consortia, comprised of eligible Indian Tribes, are eligible for '
  || 'funding.) • Nonprofit organization described in section 501(c)(3) of the IRC. • Qualified community development entity as defined in '
  || 'section 45D of the IRC.',
  'and so does WL2''s, from the section''s own text at the document offsets of a section that does not start at 0');
select is((select count(*)::int from grant_requirements q where q.origin = 'document_extract' and q.review_state = 'pending'
             and q.citation_section like 'Section _. %, page 1'), 6, 'each is pending and cited to its section and page');

-- ---------------------------------------------------------------- removing one entry resets the list's rule (as T28a-a I-A)

set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_requirement_decide(pg_temp.group_rule(), true, null)$$, 'the admin approves the list''s rule');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(17), 'This entry is read with the others.')$$,
  'staff remove one entry that is not the list''s first');
reset role;
select is((select review_state || ' ' || review_note from grant_requirements where id = pg_temp.group_rule()),
  'pending The funder research changed. Check this rule again.', 'the list''s approved rule waits for a person again, with its note');

-- ---------------------------------------------------------------- the re-created functions

select is((select array_agg(p.proname || ' ' || p.prosecdef || ' ' || array_to_string(p.proconfig, ',') || ' '
                            || coalesce(array_to_string(array(select r from unnest(array['anon', 'authenticated', 'service_role']) r
                                                              where has_function_privilege(r, p.oid, 'execute') order by r), ','), '')
                            order by p.proname)
           from pg_proc p where p.oid in ('private.grant_profile_drafts(bigint, bigint)'::regprocedure, 'private.grant_is_definition(text)'::regprocedure,
                                          'public.grant_profile_item_remove(bigint, text)'::regprocedure)),
  array['grant_is_definition false search_path="" ', 'grant_profile_drafts false search_path="" ',
        'grant_profile_item_remove true search_path="" authenticated'],
  'the helpers have an empty search_path and no API role; item_remove stays security definer, for members only');
select is((select array_agg(v.q order by v.q) from (values
    ('Local government means a county, borough or city.'), ('The term "small business" means a firm with fewer than 500 employees.'),
    ('For purposes of this notice, tribe means a federally recognized tribe.'), ('Eligible entities include government organizations and tribes.'),
    ('Each applicant must show what community support means to them.'), ('Applicants must be small businesses, which means firms with few staff.'),
    ('Qualified community development entity as defined in section 45D of the IRC.')) v (q) where private.grant_is_definition(v.q)),
  array['For purposes of this notice, tribe means a federally recognized tribe.', 'Local government means a county, borough or city.',
        'The term "small business" means a firm with fewer than 500 employees.'],
  'a definition says what a term means; a rule that uses the word "means", or says "as defined in", is not one');

select * from finish();
rollback;
