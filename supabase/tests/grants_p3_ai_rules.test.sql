begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_sources.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(55);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 15 (spec §4.4.1, §8.4, §13.3; rulings T15-a to T15-d): funder and program AI-use rules and the drafting gate. Fixtures
-- (superuser; rolled back): agency P is the platform's own (PO its owner); agency A has AO (owner), AA (admin) and AS (staff) and the funding
-- client FA; agency B has BA (admin) and the funding client FB; 6666 is a session in no agency. Funders: us:t-top > us:t-mid > us:t-leaf, and
-- us:t-other alone. Grants: air-1 (us:t-leaf) and air-2 (us:t-other), both public; FA and FB each have an application on both.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-p'), ('agency-a'), ('agency-b');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies where name in ('agency-a', 'agency-b');
insert into companies (client_id, name) select id, 'K-' || name from clients where name in ('FA', 'FB');
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name in ('K-FA', 'K-FB');

insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from)
  values ('us:t-top', 'Top Department', 'federal_agency', 'live', 'tests'), ('us:t-other', 'Other Agency', 'federal_agency', 'live', 'tests');
insert into grant_funders (funder_key, name, kind, parent_funder_id, data_origin, retrieved_from)
  select 'us:t-mid', 'Mid Office', 'federal_subagency', id, 'live', 'tests' from grant_funders where funder_key = 'us:t-top';
insert into grant_funders (funder_key, name, kind, parent_funder_id, data_origin, retrieved_from)
  select 'us:t-leaf', 'Leaf Institute', 'federal_subagency', id, 'live', 'tests' from grant_funders where funder_key = 'us:t-mid';
insert into grant_funder_codes (source_key, code, funder_id)
  select 'grants_gov', v.c, f.id from (values ('T-LEAF', 'us:t-leaf'), ('T-OTHER', 'us:t-other')) v (c, k) join grant_funders f on f.funder_key = v.k;
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', v.s, 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', v.t, 'funder_code', v.c, 'official_url', 'https://grants.gov/search-results-detail/' || v.s,
  'source_status', 'posted'))
  from (values ('air-1', 'A leaf grant', 'T-LEAF'), ('air-2', 'An other grant', 'T-OTHER')) v (s, t, c);
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w join companies k on k.id = w.company_id and k.name in ('K-FA', 'K-FB')
  cross join grant_opportunities o where o.source_id in ('air-1', 'air-2');

-- official documents with stored text: one per funder level, the grant's own NOFO, and agency B's private note on the leaf funder
insert into grant_knowledge_items (owner_agency_id, scope, funder_id, opportunity_id, doc_type, title, source_url, licence_status, licence_basis,
                                   evidence_label, data_origin, retrieved_from)
  select (select id from agencies where name = v.owner), v.scope, f.id, o.id, v.doc, v.title, v.url, 'public_domain_us_gov', '17 U.S.C. 105',
         'verified', 'live', 'https://example.gov'
  from (values (null, 'funder', 'us:t-leaf', null, 'notice', 'AIR leaf notice', 'https://leaf.example.gov/ai'),
               (null, 'program', null, 'air-1', 'nofo', 'AIR leaf grant NOFO', 'https://leaf.example.gov/nofo'),
               (null, 'funder', 'us:t-top', null, 'policy_guide', 'AIR top policy', 'https://top.example.gov/policy'),
               (null, 'funder', 'us:t-other', null, 'notice', 'AIR other notice', 'https://other.example.gov/ai'),
               ('agency-b', 'funder', 'us:t-leaf', null, 'guidance_page', 'AIR agency B note', 'https://leaf.example.gov/b-note')
       ) v (owner, scope, fkey, src, doc, title, url)
  left join grant_funders f on f.funder_key = v.fkey left join grant_opportunities o on o.source_id = v.src;
insert into grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, owner_agency_id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live'
  from grant_knowledge_items where title like 'AIR %';
insert into grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, i.owner_agency_id, 1, 'Use of AI', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  join (values ('AIR leaf notice', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'),
               ('AIR leaf grant NOFO', 'Applicants may use AI tools to help prepare any part of this application. Non-discrimination-and-accessibility-requirements apply.'),
               ('AIR top policy', 'Generative AI tools may not be used to write any part of an application to the department. Applicants must disclose any use of AI tools in a statement attached to the application.'),
               ('AIR other notice', 'Each applicant must disclose in the project narrative whether AI tools were used to prepare it.'),
               ('AIR agency B note', 'Our agency reads this funder as allowing AI tools for every section of an application.')) t (title, body)
    on t.title = i.title;

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.agency(p_name text) returns bigint language sql as $$ select id from public.agencies where name = p_name $$;
create function pg_temp.funder(p_key text) returns bigint language sql as $$ select id from public.grant_funders where funder_key = p_key $$;
-- security definer: these look up rows the caller may not read (agency B passes the real id of A's application)
create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.app(p_client text, p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a join public.clients c on c.id = a.client_id join public.grant_opportunities o on o.id = a.opportunity_id
  where c.name = p_client and o.source_id = p_grant;
$$;
create function pg_temp.section(p_title text) returns bigint language sql security definer as $$
  select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = p_title;
$$;
create function pg_temp.rule_id(p_rule text, p_target text) returns bigint language sql security definer as $$
  select max(r.id) from public.grant_ai_use_rules r left join public.grant_funders f on f.id = r.funder_id
  left join public.grant_opportunities o on o.id = r.opportunity_id where r.rule = p_rule and p_target in (f.funder_key, o.source_id);
$$;
-- the gate as the caller sees it (security invoker), and the same call from a security definer wrapper (owned by the superuser, so row-level
-- security does not apply inside it): T15-c
create function pg_temp.scope(p_app bigint) returns text language sql as $$
  select s.scope || ' ' || s.rule || ' ' || coalesce(s.rule_id::text, '-') from public.grant_ai_drafting_scope(p_app) s;
$$;
create function pg_temp.scope_definer(p_app bigint) returns text language sql security definer as $$
  select s.scope || ' ' || s.rule || ' ' || coalesce(s.rule_id::text, '-') from public.grant_ai_drafting_scope(p_app) s;
$$;
grant execute on function pg_temp.as_user(text), pg_temp.agency(text), pg_temp.funder(text), pg_temp.grant_id(text), pg_temp.app(text, text),
  pg_temp.section(text), pg_temp.rule_id(text, text), pg_temp.scope(bigint), pg_temp.scope_definer(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- T15-a: private.grant_fold equals fold

-- The shared case table, [input, expected] as JSON: tests/unit/grants/ai-rule.test.ts reads these same rows and checks fold
-- (src/lib/grants/research/split.ts) against them. JS \s holds NBSP, U+FEFF and U+2028; it does not hold U+001C or U+0085 (Postgres's ICU \s
-- does, Task 11).
create temp table fold_cases as select c ->> 0 as input, c ->> 1 as expected from jsonb_array_elements($fold_cases$[
  ["Two words  here", "two words here"],
  ["zero﻿width no-break", "zero width no-break"],
  ["line separator paragraph", "line separator paragraph"],
  ["tab\t\n\t and newline\n\nrun", "tab and newline run"],
  ["   leading and trailing   ", "leading and trailing"],
  ["UPPER CASE ASCII", "upper case ascii"],
  ["ÉCOLE Été", "école été"],
  ["vertical\u000bform\u000ccarriage\rreturn", "vertical form carriage return"],
  ["　ideographic em medium narrow ogham　", "ideographic em medium narrow ogham"],
  ["file\u001cseparator", "file\u001cseparator"],
  ["next\u0085line", "next\u0085line"],
  ["", ""],
  [" \t ﻿ ", ""]
]$fold_cases$::jsonb) c;
select is((select count(*)::int from fold_cases), 13, 'the shared fold case table has its 13 rows');
select is((select string_agg(to_json(input)::text || ' gave ' || to_json(private.grant_fold(input))::text, '; ') from fold_cases
           where private.grant_fold(input) is distinct from expected), null, 'private.grant_fold gives the expected fold for every case');

-- ---------------------------------------------------------------- the table: no delete path for any role (T15-d)

select throws_ok($$insert into grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, section_id, quote, source_url)
  values (pg_temp.funder('us:t-leaf'), pg_temp.grant_id('air-1'), pg_temp.agency('agency-a'), 'allowed', pg_temp.section('AIR leaf notice'),
          'A quote of the rule as it is written.', 'https://leaf.example.gov/ai')$$,
  '23514', null, 'a rule names exactly one of a funder or a grant');
select is(array[has_table_privilege('anon', 'public.grant_ai_use_rules', 'delete'), has_table_privilege('authenticated', 'public.grant_ai_use_rules', 'delete'),
                has_table_privilege('service_role', 'public.grant_ai_use_rules', 'delete'), has_table_privilege('authenticated', 'public.grant_ai_use_rules', 'insert'),
                has_table_privilege('authenticated', 'public.grant_ai_use_rules', 'update'), has_table_privilege('anon', 'public.grant_ai_use_rules', 'select')],
  array[false, false, false, false, false, false], 'no role may delete, insert or update a rule, and anonymous may not read one');
select is((select array_agg(cmd::text) from pg_policies where schemaname = 'public' and tablename = 'grant_ai_use_rules'), array['SELECT'],
  'the table has a select policy only: no delete policy exists');
select is(array[has_function_privilege('anon', 'public.grant_ai_rule_record(jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_ai_rule_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_ai_rule_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_ai_rule_approve(bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_ai_rule_supersede(bigint, jsonb, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_ai_drafting_scope(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_ai_drafting_scope(bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_ai_drafting_scope(bigint)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_ai_drafting_require(bigint)', 'execute'),
                has_function_privilege('service_role', 'private.grant_ai_drafting_require(bigint)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_fold(text)', 'execute')],
  array[false, false, true, true, true, true, true, false, false, false, false],
  'members call the writers; members and the service role read the gate; the private helpers are SQL-only');

-- ---------------------------------------------------------------- no rule at any level

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select results_eq($$select * from public.grant_ai_drafting_scope(pg_temp.app('FA', 'air-1'))$$,
  $$values ('strategy_outline_review_only'::text, 'not_stated'::text, null::bigint)$$, 'no rule gives (strategy_outline_review_only, not_stated, null)');
reset role;
select throws_ok($$select private.grant_ai_drafting_require(pg_temp.app('FA', 'air-1'))$$, 'GR046', null,
  'with no rule recorded, drafting is refused with GR046');

-- ---------------------------------------------------------------- a program-level rule: staff record, an owner or admin approves

set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'allowed', 'section_id', pg_temp.section('AIR leaf grant NOFO'), 'quote', 'Applicants may use AI tools to help prepare any part of this application.'))$$,
  '42501', null, 'a session in no agency cannot record a rule');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select ok(public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'allowed', 'section_id', pg_temp.section('AIR leaf grant NOFO'),
  'quote', E'APPLICANTS  may use AI tools\nto help prepare any part of this application.')) > 0,
  'staff record a program-level rule; the quote is found under the fold (case, NBSP and a newline differ from the stored text)');
reset role;
select is((select action || ' ' || agency_id from audit_log where object_type = 'grant_ai_use_rule' and object_id = pg_temp.rule_id('allowed', 'air-1')::text),
  'grant_ai_rule.record ' || pg_temp.agency('agency-a'), 'recording is audited on the recording agency');
select results_eq($$select array_agg(n.user_id::text order by n.user_id), min(n.link), min(n.text) from notifications n
                    where n.engine_key like 'grant_ai_rule_review:%'$$,
  $$values (array['22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333'],
            '/clients/' || (select id from clients where name = 'FA') || '/grants/' || pg_temp.grant_id('air-1') || '/research',
            'An AI rule is waiting for approval: A leaf grant.')$$,
  'the agency''s owners and admins are told the rule waits for approval, with a link to the grant''s research page');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.scope(pg_temp.app('FA', 'air-1')), 'strategy_outline_review_only not_stated -', 'an unapproved rule does not count');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select public.grant_ai_rule_approve(pg_temp.rule_id('allowed', 'air-1'))$$, 'GR004', null, 'staff cannot approve a rule (GR004)');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select public.grant_ai_rule_approve(pg_temp.rule_id('allowed', 'air-1'))$$, 'P0002', null,
  'another agency''s admin cannot find agency A''s rule');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_ai_rule_approve(pg_temp.rule_id('allowed', 'air-1'))$$, 'an admin of the agency approves it');
reset role;
select is((select action || ' ' || agency_id from audit_log where action = 'grant_ai_rule.approve' and object_id = pg_temp.rule_id('allowed', 'air-1')::text),
  'grant_ai_rule.approve ' || pg_temp.agency('agency-a'), 'approval is audited on the agency');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.scope(pg_temp.app('FA', 'air-1')), 'full_drafting allowed ' || pg_temp.rule_id('allowed', 'air-1'),
  'the approved grant-level allowed opens full drafting for agency A');

-- ---------------------------------------------------------------- T15-c: agency A's program-level rule never counts for agency B

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.scope(pg_temp.app('FB', 'air-1')), 'strategy_outline_review_only not_stated -',
  'agency A''s program-level allowed leaves agency B''s scope strategy_outline_review_only');
select is(pg_temp.scope_definer(pg_temp.app('FB', 'air-1')), 'strategy_outline_review_only not_stated -',
  'also when grant_ai_drafting_scope is called from a security definer wrapper');
reset role;
set local role service_role;
select is(pg_temp.scope(pg_temp.app('FB', 'air-1')), 'strategy_outline_review_only not_stated -', 'and when the service role calls it');
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.scope(pg_temp.app('FA', 'air-1')), 'strategy_outline_review_only not_stated -',
  'agency B asking about agency A''s application learns nothing of A''s rule');
select is((select count(*)::int from grant_ai_use_rules), 0, 'agency B reads none of agency A''s program-level rules');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*)::int from grant_ai_use_rules), 1, 'agency A''s staff read the agency''s own program-level rule');

-- ---------------------------------------------------------------- T15-b: the citation (GR031)

select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'disclosure_required', 'section_id', pg_temp.section('AIR other notice'),
  'quote', 'Each applicant must disclose in the project narrative whether AI tools were used to prepare it.'))$$,
  'GR031', null, 'a quote from a section of an unrelated item (another funder''s notice) raises GR031');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'allowed', 'section_id', pg_temp.section('AIR leaf grant NOFO'),
  'quote', 'Applicants may use AI tools to help prepare every part of this application.'))$$,
  'GR031', null, 'a quote with one changed word raises GR031');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'allowed', 'section_id', pg_temp.section('AIR leaf grant NOFO'), 'quote', 'Applicants may use AI tools'))$$,
  'GR031', null, 'a quote under 30 characters raises GR031, though the words are in the section');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'allowed', 'section_id', pg_temp.section('AIR leaf grant NOFO'), 'quote', 'Non-discrimination-and-accessibility-requirements apply.'))$$,
  'GR031', null, 'a quote under 4 words raises GR031, though it is 30 characters or more and in the section');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'allowed', 'section_id', pg_temp.section('AIR agency B note'),
  'quote', 'Our agency reads this funder as allowing AI tools for every section of an application.'))$$,
  'GR031', null, 'another agency''s private document on the same funder cannot back a rule (GR031, as if it did not exist)');

-- ---------------------------------------------------------------- funder-level rules: the platform owner records and approves

select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-leaf'), 'rule', 'no_substantial_ai',
  'section_id', pg_temp.section('AIR leaf notice'),
  'quote', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'))$$,
  'GR030', null, 'an agency admin cannot record a funder-level rule (GR030)');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select ok(public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-leaf'), 'rule', 'no_substantial_ai',
  'section_id', pg_temp.section('AIR leaf notice'),
  'quote', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.')) > 0,
  'the platform owner records a funder-level rule');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_ai_rule_approve(pg_temp.rule_id('no_substantial_ai', 'us:t-leaf'))$$, 'GR030', null,
  'an agency admin cannot approve a funder-level rule (GR030)');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.grant_ai_rule_approve(pg_temp.rule_id('no_substantial_ai', 'us:t-leaf'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.scope(pg_temp.app('FA', 'air-1')), 'strategy_outline_review_only no_substantial_ai ' || pg_temp.rule_id('no_substantial_ai', 'us:t-leaf'),
  'a funder-level no_substantial_ai beats a grant-level allowed');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.scope(pg_temp.app('FB', 'air-1')), 'strategy_outline_review_only no_substantial_ai ' || pg_temp.rule_id('no_substantial_ai', 'us:t-leaf'),
  'a funder-level rule counts for every agency');
reset role;
select is((select string_agg(action || ' ' || agency_id, ', ' order by id) from audit_log
           where object_type = 'grant_ai_use_rule' and object_id = pg_temp.rule_id('no_substantial_ai', 'us:t-leaf')::text),
  'grant_ai_rule.record ' || pg_temp.agency('agency-p') || ', grant_ai_rule.approve ' || pg_temp.agency('agency-p'),
  'a funder-level rule is audited on the platform''s own agency');

-- the grandparent funder's rule applies to the leaf's grant
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.grant_ai_rule_approve(public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-top'), 'rule', 'prohibited',
  'section_id', pg_temp.section('AIR top policy'), 'quote', 'Generative AI tools may not be used to write any part of an application to the department.')));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.scope(pg_temp.app('FA', 'air-1')), 'strategy_outline_review_only prohibited ' || pg_temp.rule_id('prohibited', 'us:t-top'),
  'a rule on the grandparent funder applies (and is the strictest)');
reset role;
select throws_ok($$select private.grant_ai_drafting_require(pg_temp.app('FA', 'air-1'))$$, 'GR043', null,
  'grant_ai_drafting_require raises GR043 for prohibited');

-- ---------------------------------------------------------------- T15-d: supersede, the only change; the old row stays

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select public.grant_ai_rule_supersede(pg_temp.rule_id('allowed', 'air-1'), jsonb_build_object('rule', 'disclosure_encouraged',
  'section_id', pg_temp.section('AIR leaf grant NOFO'), 'quote', 'Applicants may use AI tools to help prepare any part of this application.'),
  'Staff try to change the rule.')$$, 'GR004', null, 'staff cannot supersede a rule (GR004)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_ai_rule_supersede(pg_temp.rule_id('prohibited', 'us:t-top'), jsonb_build_object('rule', 'allowed',
  'section_id', pg_temp.section('AIR top policy'), 'quote', 'Applicants must disclose any use of AI tools in a statement attached to the application.'),
  'An admin tries to change the funder rule.')$$, 'GR030', null, 'an agency admin cannot supersede a funder-level rule (GR030)');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select public.grant_ai_rule_supersede(pg_temp.rule_id('prohibited', 'us:t-top'), jsonb_build_object('rule', 'disclosure_required',
  'section_id', pg_temp.section('AIR top policy'), 'quote', 'Applicants must disclose any use of AI tools in a statement attached to the application.'),
  '   ')$$, '22023', null, 'a supersede needs a note');
select ok(public.grant_ai_rule_supersede(pg_temp.rule_id('prohibited', 'us:t-top'), jsonb_build_object('rule', 'disclosure_required',
  'section_id', pg_temp.section('AIR top policy'), 'quote', 'Applicants must disclose any use of AI tools in a statement attached to the application.'),
  'The department replaced its policy with a disclosure rule.') > 0, 'the platform owner supersedes the funder-level rule with a newer cited one');
reset role;
select results_eq($$select o.superseded_by = n.id, o.superseded_at is not null, o.superseded_note, o.approved_at is not null,
                           n.approved_by::text, n.superseded_at is null
                    from grant_ai_use_rules o, grant_ai_use_rules n
                    where o.id = pg_temp.rule_id('prohibited', 'us:t-top') and n.id = pg_temp.rule_id('disclosure_required', 'us:t-top')$$,
  $$values (true, true, 'The department replaced its policy with a disclosure rule.', true, '11111111-1111-1111-1111-111111111111', true)$$,
  'the superseded row still exists, names its replacement and the note; the replacement is approved by the person who superseded');
select is((select string_agg(action || ' ' || agency_id, ', ') from audit_log
           where object_id = pg_temp.rule_id('prohibited', 'us:t-top')::text and action = 'grant_ai_rule.supersede'),
  'grant_ai_rule.supersede ' || pg_temp.agency('agency-p'), 'one audit_log row grant_ai_rule.supersede is written');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.scope(pg_temp.app('FA', 'air-1')), 'strategy_outline_review_only no_substantial_ai ' || pg_temp.rule_id('no_substantial_ai', 'us:t-leaf'),
  'a superseded rule does not count: the grant falls back to the strictest rule still in force');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select public.grant_ai_rule_supersede(pg_temp.rule_id('prohibited', 'us:t-top'), jsonb_build_object('rule', 'disclosure_required',
  'section_id', pg_temp.section('AIR top policy'), 'quote', 'Applicants must disclose any use of AI tools in a statement attached to the application.'),
  'Again.')$$, '22023', null, 'a rule already replaced cannot be replaced again');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select ok(public.grant_ai_rule_supersede(pg_temp.rule_id('allowed', 'air-1'), jsonb_build_object('rule', 'disclosure_encouraged',
  'section_id', pg_temp.section('AIR leaf grant NOFO'), 'quote', 'Applicants may use AI tools to help prepare any part of this application.'),
  'The program office asks applicants to say how AI tools were used.') > 0, 'an admin of the agency supersedes the agency''s program-level rule');
select throws_ok($$select public.grant_ai_rule_approve(pg_temp.rule_id('allowed', 'air-1'))$$, '22023', null, 'a replaced rule cannot be approved again');
reset role;
select is((select count(*)::int from audit_log where object_id = pg_temp.rule_id('allowed', 'air-1')::text and action = 'grant_ai_rule.supersede'
           and agency_id = pg_temp.agency('agency-a')), 1, 'the program-level supersede writes one audit row on the agency');

-- ---------------------------------------------------------------- grant_ai_drafting_require returns for a disclosure rule

select throws_ok($$select private.grant_ai_drafting_require(pg_temp.app('FA', 'air-2'))$$, 'GR046', null,
  'grant_ai_drafting_require raises GR046 for a grant with no rule');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.grant_ai_rule_approve(public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-other'), 'rule', 'disclosure_required',
  'section_id', pg_temp.section('AIR other notice'), 'quote', 'Each applicant must disclose in the project narrative whether AI tools were used to prepare it.',
  'disclosure_text', 'Each applicant must disclose in the project narrative whether AI tools were used to prepare it.')));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.scope(pg_temp.app('FA', 'air-2')), 'full_drafting disclosure_required ' || pg_temp.rule_id('disclosure_required', 'us:t-other'),
  'an approved disclosure_required opens full drafting');
reset role;
select lives_ok($$select private.grant_ai_drafting_require(pg_temp.app('FA', 'air-2'))$$, 'grant_ai_drafting_require returns for disclosure_required');

-- ---------------------------------------------------------------- reads, and every row kept

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array_agg(rule order by id) from grant_ai_use_rules), array['no_substantial_ai', 'prohibited', 'disclosure_required', 'disclosure_required'],
  'another agency reads every funder-level rule (superseded ones too) and none of agency A''s');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*)::int from grant_ai_use_rules), 0, 'a session in no agency reads no rule');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$delete from grant_ai_use_rules$$, '42501', null, 'an owner cannot delete a rule');
reset role;
select is((select count(*)::int from grant_ai_use_rules), 6, 'every rule recorded is kept, the superseded ones included');

select * from finish();
rollback;
