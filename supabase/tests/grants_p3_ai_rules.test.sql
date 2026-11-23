begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_sources.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(85);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 15 (spec §4.4.1, §8.4, §13.3; rulings T15-a to T15-g): funder and program AI-use rules and the drafting gate. Fixtures
-- (superuser; rolled back): agency P is the platform's own (PO its owner); agency A has AO (owner), AA (admin) and AS (staff) and the funding
-- client FA; agency B has BA (admin) and the funding client FB; 6666 is a session in no agency. Funders: us:t-top > us:t-mid > us:t-leaf, and
-- us:t-other and us:t-state alone. Grants: air-1 (us:t-leaf), air-2 (us:t-other) and air-3 (us:t-state), all public; FA and FB each have an
-- application on each.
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
  values ('us:t-top', 'Top Department', 'federal_agency', 'live', 'tests'), ('us:t-other', 'Other Agency', 'federal_agency', 'live', 'tests'),
         ('us:t-state', 'State Office', 'state_agency', 'live', 'tests');
insert into grant_funders (funder_key, name, kind, parent_funder_id, data_origin, retrieved_from)
  select 'us:t-mid', 'Mid Office', 'federal_subagency', id, 'live', 'tests' from grant_funders where funder_key = 'us:t-top';
insert into grant_funders (funder_key, name, kind, parent_funder_id, data_origin, retrieved_from)
  select 'us:t-leaf', 'Leaf Institute', 'federal_subagency', id, 'live', 'tests' from grant_funders where funder_key = 'us:t-mid';
insert into grant_funder_codes (source_key, code, funder_id)
  select 'grants_gov', v.c, f.id from (values ('T-LEAF', 'us:t-leaf'), ('T-OTHER', 'us:t-other'), ('T-STATE', 'us:t-state')) v (c, k)
  join grant_funders f on f.funder_key = v.k;
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', v.s, 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', v.t, 'funder_code', v.c, 'official_url', 'https://grants.gov/search-results-detail/' || v.s,
  'source_status', 'posted'))
  from (values ('air-1', 'A leaf grant', 'T-LEAF'), ('air-2', 'An other grant', 'T-OTHER'), ('air-3', 'A state grant', 'T-STATE')) v (s, t, c);
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w join companies k on k.id = w.company_id and k.name in ('K-FA', 'K-FB')
  cross join grant_opportunities o where o.source_id in ('air-1', 'air-2', 'air-3');
-- Gate 3A I-2: agency A's staff-entered grant air-staff, whose agency code (HHS-NIH11, a Grants.gov code) maps to no funder for its source
-- (staff), and FA's application on it
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash,
                                 review_state, funder_code, funder_name)
  select 'staff', 'air-staff', id, 'live', 'https://grants.nih.gov', 'A staff-entered NIH grant', 'https://grants.nih.gov/air-staff', 'open', 'x', 'pending',
         'HHS-NIH11', 'National Institutes of Health'
  from agencies where name = 'agency-a';
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w join companies k on k.id = w.company_id and k.name = 'K-FA'
  cross join grant_opportunities o where o.source_id = 'air-staff';

-- official documents: one per funder level, the grant's own NOFO, agency B's private note on that grant, a sibling grant's NOFO that names
-- the leaf funder, sources a rule may not cite (replaced, revoked, excluded, a sample, reported, test data), one re-fetched later, and a
-- state page that is link_only (never fetched: no version, no section). All public domain with stored text unless changed below.
insert into grant_knowledge_items (owner_agency_id, scope, funder_id, opportunity_id, doc_type, title, source_url, licence_status, licence_basis,
                                   evidence_label, data_origin, retrieved_from)
  select (select id from agencies where name = v.owner), v.scope, f.id, o.id, v.doc, v.title, v.url, 'public_domain_us_gov', '17 U.S.C. 105',
         'verified', 'live', 'https://example.gov'
  from (values (null, 'funder', 'us:t-leaf', null, 'notice', 'AIR leaf notice', 'https://leaf.example.gov/ai'),
               (null, 'program', null, 'air-1', 'nofo', 'AIR leaf grant NOFO', 'https://leaf.example.gov/nofo'),
               (null, 'funder', 'us:t-top', null, 'policy_guide', 'AIR top policy', 'https://top.example.gov/policy'),
               (null, 'funder', 'us:t-other', null, 'notice', 'AIR other notice', 'https://other.example.gov/ai'),
               ('agency-b', 'program', null, 'air-1', 'guidance_page', 'AIR agency B note', 'https://leaf.example.gov/b-note'),
               (null, 'program', 'us:t-leaf', 'air-2', 'nofo', 'AIR sibling NOFO', 'https://other.example.gov/sibling-nofo'),
               (null, 'funder', 'us:t-leaf', null, 'notice', 'AIR old leaf notice', 'https://leaf.example.gov/ai-2023'),
               (null, 'funder', 'us:t-leaf', null, 'notice', 'AIR revoked notice', 'https://leaf.example.gov/revoked'),
               (null, 'funder', 'us:t-leaf', null, 'notice', 'AIR excluded notice', 'https://leaf.example.gov/excluded'),
               (null, 'funder', 'us:t-leaf', null, 'sample_application', 'AIR sample application', 'https://leaf.example.gov/sample'),
               (null, 'funder', 'us:t-leaf', null, 'faq', 'AIR reported page', 'https://leaf.example.gov/reported'),
               (null, 'funder', 'us:t-leaf', null, 'notice', 'AIR fixture notice', 'https://leaf.example.gov/fixture'),
               (null, 'funder', 'us:t-other', null, 'notice', 'AIR other refetch', 'https://other.example.gov/refetch'),
               (null, 'funder', 'us:t-state', null, 'program_page', 'AIR state page', 'https://state.example.gov/program'),
               (null, 'funder', 'us:t-state', null, 'notice', 'AIR member link', 'https://state.example.gov/ai-notice'),
               (null, 'funder', 'us:t-state', null, 'notice', 'AIR no limit link', 'https://state.example.gov/ai-faq'),
               (null, 'funder', 'us:hhs-nih', null, 'notice', 'AIR NIH notice', 'https://grants.nih.gov/air-test/ai-notice'),
               ('agency-a', 'program', null, 'air-staff', 'nofo', 'AIR staff grant NOFO', 'https://grants.nih.gov/air-test/staff-nofo')
       ) v (owner, scope, fkey, src, doc, title, url)
  left join grant_funders f on f.funder_key = v.fkey left join grant_opportunities o on o.source_id = v.src;
-- set before any section exists, so the text guard (which nulls stored text on a licence change) has nothing to null
update grant_knowledge_items set superseded_by = (select id from grant_knowledge_items where title = 'AIR leaf notice') where title = 'AIR old leaf notice';
update grant_knowledge_items set revoked_at = now() where title = 'AIR revoked notice';
update grant_knowledge_items set licence_status = 'excluded', excluded_reason = 'Excluded in a test' where title = 'AIR excluded notice';
update grant_knowledge_items set evidence_label = 'reported' where title = 'AIR reported page';
-- Gate 3A I-1: the state page as grant_knowledge_item_auto registers a state or local page (30 words), and a link-only document a member added
-- (grant_knowledge_item_add: 0 words)
update grant_knowledge_items set licence_status = 'link_only', licence_basis = null, max_quote_words = 30 where title = 'AIR state page';
update grant_knowledge_items set licence_status = 'link_only', licence_basis = null, max_quote_words = 0 where title = 'AIR member link';
-- Task 18a fix round 1 (review Minor 2): a link-only item with no recorded limit (a direct review call can leave it null)
update grant_knowledge_items set licence_status = 'link_only', licence_basis = null, max_quote_words = null where title = 'AIR no limit link';
insert into grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, owner_agency_id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live'
  from grant_knowledge_items where title like 'AIR %' and title not in ('AIR state page', 'AIR member link', 'AIR no limit link');
select set_config('app.grants_seed', 'on', true);
update grant_knowledge_items set data_origin = 'fixture' where title = 'AIR fixture notice';
update grant_knowledge_versions set data_origin = 'fixture' where item_id = (select id from grant_knowledge_items where title = 'AIR fixture notice');
select set_config('app.grants_seed', 'off', true);
insert into grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, i.owner_agency_id, 1, 'Use of AI', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  join (values ('AIR leaf notice', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'),
               ('AIR leaf grant NOFO', 'Applicants may use AI tools to help prepare any part of this application. Unacceptable uses of AI tools include drafting any section of the application. Non-discrimination-and-accessibility-requirements apply.'),
               ('AIR top policy', 'Generative AI tools may not be used to write any part of an application to the department. Applicants must disclose any use of AI tools in a statement attached to the application.'),
               ('AIR other notice', 'Each applicant must disclose in the project narrative whether AI tools were used to prepare it.'),
               ('AIR agency B note', 'Our agency reads this funder as allowing AI tools for every section of an application.'),
               ('AIR sibling NOFO', 'Applicants to the sibling program may use AI tools for any part of the application.'),
               ('AIR old leaf notice', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'),
               ('AIR revoked notice', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'),
               ('AIR excluded notice', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'),
               ('AIR sample application', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'),
               ('AIR reported page', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'),
               ('AIR fixture notice', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'),
               ('AIR other refetch', 'Applications written mostly by AI tools will not be read by the agency reviewers.'),
               ('AIR NIH notice', 'NIH will not consider applications that are substantially developed by AI to be original ideas of applicants.'),
               ('AIR staff grant NOFO', 'Applicants may use AI tools to prepare any part of this staff-entered application.')) t (title, body)
    on t.title = i.title;
-- the other notice has a second section, where its disclosure wording sits
insert into grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, null, 2, 'Disclosure', 100, 170, encode(sha256(convert_to('d2', 'UTF8')), 'hex'),
         'State in the narrative which AI tools were used and for what purpose.'
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id where i.title = 'AIR other notice';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title like 'AIR %';
-- an older version of the leaf notice, no longer current, holding the same words
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to('old', 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live'
  from grant_knowledge_items where title = 'AIR leaf notice';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Use of AI', 0, 104, encode(sha256(convert_to('old1', 'UTF8')), 'hex'),
         'Applications that are substantially written by generative AI tools will not be accepted by the institute.'
  from grant_knowledge_versions v where v.text_hash = encode(sha256(convert_to('old', 'UTF8')), 'hex');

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
create function pg_temp.item(p_title text) returns bigint language sql security definer as $$ select id from public.grant_knowledge_items where title = p_title $$;
-- section 1 of the item's current version; old_section: the section of a version that is not current
create function pg_temp.section(p_title text) returns bigint language sql security definer as $$
  select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id = s.version_id
  where i.title = p_title and s.section_no = 1;
$$;
create function pg_temp.old_section(p_title text) returns bigint language sql security definer as $$
  select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id <> s.version_id
  where i.title = p_title;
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
-- a funder-level no_substantial_ai on the leaf funder citing p_section with the leaf notice's words (security invoker: as the caller)
create function pg_temp.leaf_rule(p_section bigint) returns bigint language sql as $$
  select public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-leaf'), 'rule', 'no_substantial_ai', 'section_id', p_section,
    'quote', 'Applications that are substantially written by generative AI tools will not be accepted by the institute.'));
$$;
grant execute on function pg_temp.as_user(text), pg_temp.agency(text), pg_temp.funder(text), pg_temp.grant_id(text), pg_temp.app(text, text),
  pg_temp.leaf_rule(bigint), pg_temp.item(text), pg_temp.section(text), pg_temp.old_section(text), pg_temp.rule_id(text, text), pg_temp.scope(bigint),
  pg_temp.scope_definer(bigint) to authenticated, service_role;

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
  [" \t ﻿ ", ""],
  ["İstanbul", "i̇stanbul"],
  ["ΟΔΟΣ ΣΟΦΟΣ Σ", "οδος σοφος σ"]
]$fold_cases$::jsonb) c;
select is((select count(*)::int from fold_cases), 15, 'the shared fold case table has its 15 rows');
select is((select string_agg(to_json(input)::text || ' gave ' || to_json(private.grant_fold(input))::text, '; ') from fold_cases
           where private.grant_fold(input) is distinct from expected), null, 'private.grant_fold gives the expected fold for every case');

-- ---------------------------------------------------------------- the table: no delete path for any role (T15-d)

select throws_ok($$insert into grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url)
  values (pg_temp.funder('us:t-leaf'), pg_temp.grant_id('air-1'), pg_temp.agency('agency-a'), 'allowed', pg_temp.item('AIR leaf notice'),
          pg_temp.section('AIR leaf notice'), 'A quote of the rule as it is written.', 'https://leaf.example.gov/ai')$$,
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
  'GR031', 'These words were not found in the stored text of the official document. Copy the sentence exactly as it is written.',
  'a quote with one changed word raises GR031, saying the words are not in the stored text');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'allowed', 'section_id', pg_temp.section('AIR leaf grant NOFO'),
  'quote', 'acceptable uses of AI tools include drafting any section of the application.'))$$,
  'GR031', null, 'I-1: "acceptable uses..." against "Unacceptable uses..." is refused (the match starts inside a word)');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'allowed', 'section_id', pg_temp.section('AIR leaf grant NOFO'), 'quote', 'Applicants may use AI tools to help prepare any part of this applic'))$$,
  'GR031', null, 'I-1: a quote that ends inside a word is refused');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('air-1'),
  'rule', 'allowed', 'section_id', pg_temp.section('AIR sibling NOFO'),
  'quote', 'Applicants to the sibling program may use AI tools for any part of the application.'))$$,
  'GR031', null, 'M-2: a program rule cannot cite another grant''s item, even one that names the same funder');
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
select throws_ok($$select pg_temp.leaf_rule(pg_temp.old_section('AIR leaf notice'))$$, 'GR031', null,
  'I-2: a section of a version that is no longer the item''s current one cannot back a rule');
select throws_ok($$select pg_temp.leaf_rule(pg_temp.section('AIR old leaf notice'))$$, 'GR031', null,
  'decision 4: an item replaced by a newer document cannot back a rule');
select throws_ok($$select pg_temp.leaf_rule(pg_temp.section('AIR revoked notice'))$$, 'GR031', null, 'M-1: a revoked item cannot back a rule');
select throws_ok($$select pg_temp.leaf_rule(pg_temp.section('AIR excluded notice'))$$, 'GR031', null, 'M-1: an excluded item cannot back a rule');
select throws_ok($$select pg_temp.leaf_rule(pg_temp.section('AIR sample application'))$$, 'GR031', null,
  'M-1: a sample application cannot back a rule');
select throws_ok($$select pg_temp.leaf_rule(pg_temp.section('AIR reported page'))$$, 'GR031', null,
  'M-1: an item reported by another site cannot back a rule (spec §4.2)');
select throws_ok($$select pg_temp.leaf_rule(pg_temp.section('AIR fixture notice'))$$, 'GR031', null,
  'M-1: a test-data item cannot back a rule on a live funder');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-leaf'), 'rule', 'no_substantial_ai',
  'section_id', pg_temp.section('AIR sibling NOFO'), 'quote', 'Applicants to the sibling program may use AI tools for any part of the application.'))$$,
  'GR031', null, 'M-2: a funder-level rule cannot cite a grant''s own item, even one that names the funder');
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
select throws_ok($$select public.grant_ai_rule_supersede(pg_temp.rule_id('allowed', 'air-1'), jsonb_build_object('rule', 'disclosure_encouraged',
  'section_id', pg_temp.section('AIR leaf grant NOFO'), 'quote', 'Applicants may use AI tools to help prepare any part of this application.'),
  'K-FA told us the program office changed it.')$$, 'GR059', 'This note is read by everyone in your agency. Leave out the customer''s name.',
  'FR-2 L-4: the note on a replaced rule, read across the agency, may not name one of its customers (GR059)');
select ok(public.grant_ai_rule_supersede(pg_temp.rule_id('allowed', 'air-1'), jsonb_build_object('rule', 'disclosure_encouraged',
  'section_id', pg_temp.section('AIR leaf grant NOFO'), 'quote', 'Applicants may use AI tools to help prepare any part of this application.'),
  'The program office asks applicants to say how AI tools were used.') > 0, 'an admin of the agency supersedes the agency''s program-level rule');
select throws_ok($$select public.grant_ai_rule_approve(pg_temp.rule_id('allowed', 'air-1'))$$, '22023', null, 'a replaced rule cannot be approved again');
reset role;
select is((select count(*)::int from audit_log where object_id = pg_temp.rule_id('allowed', 'air-1')::text and action = 'grant_ai_rule.supersede'
           and agency_id = pg_temp.agency('agency-a')), 1, 'the program-level supersede writes one audit row on the agency');
select throws_ok($$select private.grant_ai_drafting_require(pg_temp.app('FA', 'air-1'))$$, 'GR043', null,
  'grant_ai_drafting_require raises GR043 for no_substantial_ai too');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select public.grant_ai_rule_supersede(pg_temp.rule_id('disclosure_encouraged', 'air-1'), jsonb_build_object('rule', 'allowed',
  'section_id', pg_temp.section('AIR leaf grant NOFO'), 'quote', 'Applicants may use AI tools to help prepare any part of this application.'),
  'Agency B tries to change agency A''s rule.')$$, 'P0002', null, 'another agency''s admin cannot find, so cannot supersede, agency A''s rule');
reset role;

-- ---------------------------------------------------------------- grant_ai_drafting_require returns for a disclosure rule

select throws_ok($$select private.grant_ai_drafting_require(pg_temp.app('FA', 'air-2'))$$, 'GR046', null,
  'grant_ai_drafting_require raises GR046 for a grant with no rule');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-other'), 'rule', 'disclosure_required',
  'section_id', pg_temp.section('AIR other notice'), 'quote', 'Each applicant must disclose in the project narrative whether AI tools were used to prepare it.',
  'disclosure_text', 'Tell the agency about every AI tool used in any part of the application.'))$$,
  'GR031', null, 'M-3: disclosure text that is not in the cited document is refused');
select public.grant_ai_rule_approve(public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-other'), 'rule', 'disclosure_required',
  'section_id', pg_temp.section('AIR other notice'), 'quote', 'Each applicant must disclose in the project narrative whether AI tools were used to prepare it.',
  'disclosure_text', 'State in the narrative which AI tools were used and for what purpose.')));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.scope(pg_temp.app('FA', 'air-2')), 'full_drafting disclosure_required ' || pg_temp.rule_id('disclosure_required', 'us:t-other'),
  'an approved disclosure_required opens full drafting (its disclosure text, found in another section of the same document, was accepted)');
reset role;
select lives_ok($$select private.grant_ai_drafting_require(pg_temp.app('FA', 'air-2'))$$, 'grant_ai_drafting_require returns for disclosure_required');

-- ---------------------------------------------------------------- I-2: approval re-checks the citation

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select ok(public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-other'), 'rule', 'no_substantial_ai',
  'section_id', pg_temp.section('AIR other refetch'), 'quote', 'Applications written mostly by AI tools will not be read by the agency reviewers.')) > 0,
  'a rule is recorded from the item''s current version');
reset role;
-- the item is fetched again: a new current version, whose text no longer says it
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to('refetched', 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live'
  from grant_knowledge_items where title = 'AIR other refetch';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Use of AI', 0, 59, encode(sha256(convert_to('refetched1', 'UTF8')), 'hex'),
         'Applicants may use AI tools for any part of the application.'
  from grant_knowledge_versions v where v.text_hash = encode(sha256(convert_to('refetched', 'UTF8')), 'hex');
update grant_knowledge_items set current_version_id = (select id from grant_knowledge_versions where text_hash = encode(sha256(convert_to('refetched', 'UTF8')), 'hex'))
  where title = 'AIR other refetch';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select public.grant_ai_rule_approve(pg_temp.rule_id('no_substantial_ai', 'us:t-other'))$$, 'GR031', null,
  'I-2: approval re-checks the citation, so a rule whose item was fetched again before approval is refused');

-- ---------------------------------------------------------------- T15-e: a limiting rule from a link-only document, attested

select ok(public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-state'), 'rule', 'prohibited',
  'item_id', pg_temp.item('AIR state page'), 'quote', 'Applications written in whole or in part by AI tools will not be accepted.')) > 0,
  'T15-e: a prohibited rule is recorded from a link-only document, its quote (13 words, within the page''s 30) attested by the recorder');
reset role;
select results_eq($$select attested, section_id is null, item_id = pg_temp.item('AIR state page'), recorded_by::text, source_url
                    from grant_ai_use_rules where id = pg_temp.rule_id('prohibited', 'us:t-state')$$,
  $$values (true, true, true, '11111111-1111-1111-1111-111111111111', 'https://state.example.gov/program')$$,
  'the rule is stored as attested, citing the item (no section), with its recorder and the item''s address');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-state'), 'rule', 'allowed',
  'item_id', pg_temp.item('AIR state page'), 'quote', 'Applicants may use AI tools for any part of this state application.'))$$,
  'GR048', 'This document''s text is not stored, so the quote cannot be checked. Only a rule that limits AI can be recorded from it.',
  'T15-e, T15-h: an allowed rule cannot be recorded from a link-only document (GR048)');
select public.grant_ai_rule_approve(pg_temp.rule_id('prohibited', 'us:t-state'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.scope(pg_temp.app('FA', 'air-3')), 'strategy_outline_review_only prohibited ' || pg_temp.rule_id('prohibited', 'us:t-state'),
  'T15-e: the gate counts the approved attested prohibited rule');
reset role;

-- ---------------------------------------------------------------- Gate 3A I-1: the item's word limit holds on the link-only path too
-- (spec §7.2: a link_only item's quote shown is "None from the source"; a member-added one allows 0 words)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-state'), 'rule', 'no_substantial_ai',
  'item_id', pg_temp.item('AIR member link'), 'quote', 'Applications written by AI tools'))$$,
  'GR032', null, 'I-1: a 5-word quote from a link-only item whose limit is 0 words is refused (GR032)');
select ok(public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-state'), 'rule', 'no_substantial_ai',
  'item_id', pg_temp.item('AIR member link'))) > 0,
  'I-1: the same rule with no quote is recorded: the recorder''s attestation and the item''s link are the evidence');
reset role;
select results_eq($$select quote is null, attested, section_id is null, source_url from grant_ai_use_rules
                    where id = pg_temp.rule_id('no_substantial_ai', 'us:t-state')$$,
  $$values (true, true, true, 'https://state.example.gov/ai-notice')$$, 'I-1: the rule stores no quote, is attested and cites the item''s address');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select public.grant_ai_rule_approve(pg_temp.rule_id('no_substantial_ai', 'us:t-state'))$$,
  'I-1: approval checks the citation again, and a rule with no quote from a 0-word item passes');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-other'), 'rule', 'no_substantial_ai',
  'section_id', pg_temp.section('AIR other notice')))$$,
  'GR031', null, 'a rule cited from stored text still needs its quote (GR031)');
select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:t-state'), 'rule', 'prohibited',
  'item_id', pg_temp.item('AIR no limit link'), 'quote', 'Applications written by AI tools'))$$,
  'GR032', null, 'fix round 1 (Minor 2): a link-only item with no recorded word limit counts as 0, so a quote from it is refused (GR032)');
reset role;

-- ---------------------------------------------------------------- Gate 3A I-2: today's gate when the grant's funder is not resolved

-- Task 43a (ruling G3A-c) flips the case pinned here: the gate reads the funder of the grant's program details when its code maps to none.
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.grant_ai_rule_approve(public.grant_ai_rule_record(jsonb_build_object('funder_id', pg_temp.funder('us:hhs-nih'), 'rule', 'no_substantial_ai',
  'section_id', pg_temp.section('AIR NIH notice'),
  'quote', 'NIH will not consider applications that are substantially developed by AI to be original ideas of applicants.')));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.grant_ai_rule_approve(public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'),
  'opportunity_id', pg_temp.grant_id('air-staff'), 'rule', 'allowed', 'section_id', pg_temp.section('AIR staff grant NOFO'),
  'quote', 'Applicants may use AI tools to prepare any part of this staff-entered application.')));
select is(public.grant_funder_of(pg_temp.grant_id('air-staff')), null::bigint,
  'the staff grant''s agency code maps to no funder (its codes are looked up under its own source, staff), and it has no program details yet');
reset role;
insert into grant_program_details (opportunity_id, owner_agency_id, funder_id)
  select id, owner_agency_id, pg_temp.funder('us:hhs-nih') from grant_opportunities where source_id = 'air-staff';
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(public.grant_funder_of(pg_temp.grant_id('air-staff')), pg_temp.funder('us:hhs-nih'),
  'Task 43a: its program details name its funder (NIH), and grant_funder_of falls back to it');
select is(pg_temp.scope(pg_temp.app('FA', 'air-staff')), 'strategy_outline_review_only no_substantial_ai ' || pg_temp.rule_id('no_substantial_ai', 'us:hhs-nih'),
  'Task 43a (G3A-c): NIH''s no_substantial_ai, read through the program details'' funder, beats the grant''s approved grant-level allowed');
reset role;

-- ---------------------------------------------------------------- reads, and every row kept

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array_agg(rule order by id) from grant_ai_use_rules),
  array['no_substantial_ai', 'prohibited', 'disclosure_required', 'disclosure_required', 'no_substantial_ai', 'prohibited', 'no_substantial_ai',
        'no_substantial_ai'],
  'another agency reads every funder-level rule (superseded and unapproved ones too) and none of agency A''s');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*)::int from grant_ai_use_rules), 0, 'a session in no agency reads no rule');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$delete from grant_ai_use_rules$$, '42501', null, 'an owner cannot delete a rule');
reset role;
select is((select count(*)::int from grant_ai_use_rules), 11, 'every rule recorded is kept, the superseded ones included');

select * from finish();
rollback;
