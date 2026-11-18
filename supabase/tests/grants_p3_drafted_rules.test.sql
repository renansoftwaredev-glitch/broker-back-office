begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_sources.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(36);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 25 (spec §8.3 step 4, §4.9; Review Focus 4; task-25-carries.md): eligibility rules drafted when an agency approves funder
-- research. Fixtures (superuser; rolled back): agency A has AO (owner), AA (admin) and AS (staff, assigned to the funding client FA); agency B
-- has BA (admin) and BS (staff, assigned to FB). Grant dr-pub is public, read in full, and FA and FB each have an open application on it. Its
-- NOFO has one section, "Section C. Eligibility", whose sentences the statements below quote.
insert into auth.users (id) values ('33333333-3333-3333-3333-333333333333'), ('22222222-2222-2222-2222-222222222222'),
  ('55555555-5555-5555-5555-555555555555'), ('44444444-4444-4444-4444-444444444444'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin'),
               ('agency-b', '77777777-7777-7777-7777-777777777777', 'staff')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('FA', '55555555-5555-5555-5555-555555555555'), ('FB', '77777777-7777-7777-7777-777777777777')) v (n, u) on v.n = c.name;
insert into companies (client_id, name) select id, 'K-' || name from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, a.user_id from grant_workspaces w join client_assignments a on a.client_id = w.client_id;

select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'dr-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A drafted grant', 'official_url', 'https://grants.gov/search-results-detail/dr-pub',
  'source_status', 'posted', 'detail', true));
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w cross join grant_opportunities o where o.source_id = 'dr-pub';

insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', id, 'nofo', 'DR NOFO', 'https://grants.gov/dr-pub/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://example.gov'
  from grant_opportunities where source_id = 'dr-pub';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live'
  from grant_knowledge_items where title = 'DR NOFO';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, 1, 'Section C. Eligibility', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (values ('Only small businesses may apply for this program award. Applicants must be located in Ohio or Pennsylvania to apply. '
                      || 'Each applicant must show community support from local leaders. Applicants may have no more than fifty employees in total. '
                      || 'Applicants must hold an active registration in SAM.gov before applying. Applications must not exceed 15 pages in length overall. '
                      || 'Applicants must work in computer systems design services. Firms must have operated for at least three full years.')) t (body)
  where i.title = 'DR NOFO';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'DR NOFO';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.as_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role": "service_role"}', true) $$;
-- security definer: these look up rows the caller may not read
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
create function pg_temp.client(p_name text) returns bigint language sql security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.grant_id() returns bigint language sql security definer as $$ select id from public.grant_opportunities where source_id = 'dr-pub' $$;
create function pg_temp.section() returns bigint language sql security definer as $$
  select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = 'DR NOFO' $$;
create function pg_temp.profile(p_version int) returns bigint language sql security definer as $$
  select id from public.grant_funder_profiles where opportunity_id = pg_temp.grant_id() and version = p_version $$;
create function pg_temp.item(p_profile bigint, p_position int) returns bigint language sql security definer as $$
  select id from public.grant_profile_items where profile_id = p_profile and position = p_position and owner_agency_id is null $$;
create function pg_temp.review() returns bigint language sql security definer as $$
  select id from public.grant_requirement_reviews where opportunity_id = pg_temp.grant_id() and owner_agency_id = pg_temp.agency('agency-a') $$;
create function pg_temp.rule(p_position int) returns bigint language sql security definer as $$
  select q.id from public.grant_requirements q join public.grant_profile_items i on i.id = q.profile_item_id
  where q.owner_agency_id = pg_temp.agency('agency-a') and i.position = p_position and i.owner_agency_id is null $$;
-- an official requirement as the worker extracts it, quoting the NOFO's section (offsets set by code)
create function pg_temp.req(p_pos int, p_part text, p_text text, p_quote text, p_value jsonb) returns jsonb
language sql security definer as $$
  select jsonb_build_object('position', p_pos, 'origin', 'extract', 'part', p_part, 'claim_type', 'official_requirement', 'text', p_text,
    'value', p_value, 'section_id', s.id, 'quote', p_quote, 'char_start', strpos(s.text, p_quote) - 1,
    'char_end', strpos(s.text, p_quote) - 1 + char_length(p_quote), 'page', 1, 'occurrences', 1, 'support', 'code')
  from public.grant_knowledge_sections s where s.id = pg_temp.section();
$$;
-- the worker's statements; p_pages is the page limit's value (12 instead of 15 makes a new version, every eligibility statement unchanged).
-- 3's value does not fit its kind (carry 2); 6 is an analysis of 0 and 1, not a published rule.
create function pg_temp.items(p_pages int) returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.req(0, 'eligibility', 'Only small businesses may apply.', 'Only small businesses may apply for this program award.',
                '{"kind": "applicant_type", "rule": {"codes": ["23"]}}'),
    pg_temp.req(1, 'eligibility', 'Applicants must be in Ohio or Pennsylvania.', 'Applicants must be located in Ohio or Pennsylvania to apply.',
                '{"kind": "location", "rule": {"states": ["OH", "PA"]}}'),
    pg_temp.req(2, 'eligibility', 'Applicants need community support.', 'Each applicant must show community support from local leaders.',
                '{"kind": "other", "rule": {}}'),
    pg_temp.req(3, 'eligibility', 'Applicants have at most fifty employees.', 'Applicants may have no more than fifty employees in total.',
                '{"kind": "max_employees", "rule": {"max": "fifty"}}'),
    pg_temp.req(4, 'eligibility', 'Applicants must be registered in SAM.gov.', 'Applicants must hold an active registration in SAM.gov before applying.',
                '{"kind": "registration", "rule": {"name": "sam_gov"}}'),
    pg_temp.req(5, 'submission_rule', 'Applications have a page limit.', 'Applications must not exceed 15 pages in length overall.',
                jsonb_build_object('kind', 'page_limit', 'number', p_pages, 'unit', 'pages', 'name', null, 'doc_kind', null)),
    jsonb_build_object('position', 6, 'origin', 'infer', 'part', 'eligibility', 'claim_type', 'reasonable_analysis',
                       'text', 'Only small firms in the two states can apply.', 'builds_on_positions', '[0, 1]'::jsonb, 'confidence', 'medium'));
$$;
create function pg_temp.research(p_pages int) returns jsonb language sql security definer as $$
  select jsonb_build_object('opportunity_id', pg_temp.grant_id(), 'data_origin', 'live', 'items', pg_temp.items(p_pages),
    'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'DR NOFO')),
    'source_text_hashes', '["1111111111111111111111111111111111111111111111111111111111111111"]'::jsonb, 'sections_read', 1, 'sections_total', 1,
    'client_id', pg_temp.client('FA'), 'requested_by', '55555555-5555-5555-5555-555555555555');
$$;
-- the caller's research_waiting for p_client, kept under p_key so a later count can be read against it (other files' public research may be there)
create function pg_temp.keep_waiting(p_key text, p_client text) returns text language sql as $$
  select set_config('drafted.' || p_key, public.grant_review_counts(pg_temp.client(p_client)) ->> 'research_waiting', true);
$$;
create function pg_temp.waiting(p_key text, p_client text) returns int language sql as $$
  select (public.grant_review_counts(pg_temp.client(p_client)) ->> 'research_waiting')::int - current_setting('drafted.' || p_key)::int;
$$;
grant execute on function pg_temp.as_user(text), pg_temp.as_service(), pg_temp.agency(text), pg_temp.client(text), pg_temp.grant_id(), pg_temp.section(),
  pg_temp.profile(int), pg_temp.item(bigint, int), pg_temp.review(), pg_temp.rule(int), pg_temp.req(int, text, text, text, jsonb), pg_temp.items(int),
  pg_temp.research(int), pg_temp.keep_waiting(text, text), pg_temp.waiting(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------- the column, the by-origin check and the shape check

select col_is_null('public', 'grant_requirements', 'profile_item_id', 'grant_requirements.profile_item_id is nullable (only a drafted rule has one)');
select throws_ok($$insert into grant_requirements (opportunity_id, owner_agency_id, kind, requirement_text, citation_url, citation_section, origin, derived_from_hash)
                   select o.id, pg_temp.agency('agency-a'), 'request_range', 'A rule with no statement behind it.', o.official_url, 'Section C', 'document_extract', o.content_hash
                   from grant_opportunities o where o.source_id = 'dr-pub'$$,
  '23514', null, 'a document_extract rule without the statement it was drafted from (profile_item_id) is refused');
-- carry 2: the SQL holds each drafted kind's rule as RULE_SCHEMAS reads it (src/lib/grants/eligibility/comparators.ts); a key the schema does
-- not name fails too. request_range is not a kind spec §8.3 drafts, and other is drafted with no rule.
select is((select array_agg(v.k || ' ' || v.r order by v.n) from (values
    (1, 'applicant_type', '{"codes": ["23", "20"]}', true), (2, 'applicant_type', '{"codes": []}', false),
    (3, 'applicant_type', '{"codes": ["small_business"]}', false), (4, 'applicant_type', '{"any_of": ["small_business"]}', false),
    (5, 'for_profit', '{"for_profit": true}', true), (6, 'for_profit', '{"for_profit": "yes"}', false),
    (7, 'small_business_size', '{"standard": "sba_naics", "basis": "either"}', true),
    (8, 'small_business_size', '{"standard": "program", "basis": "employees", "max_employees": 499}', false),
    (9, 'small_business_size', '{"standard": "program", "basis": "employees", "max_employees": 499, "include_affiliates": true}', true),
    (10, 'small_business_size', '{"standard": "program", "basis": "both", "max_employees": 499, "include_affiliates": false}', false),
    (11, 'small_business_size', '{"standard": "program", "basis": "receipts", "max_receipts_cents": 99999999, "receipts_years": 5, "include_affiliates": false}', true),
    (12, 'small_business_size', '{"standard": "sba_naics", "basis": "either", "receipts_years": 11}', false),
    (13, 'location', '{"states": ["OH", "PR"], "basis": "service_area"}', true), (14, 'location', '{"states": ["OH"]}', true),
    (15, 'location', '{"states": ["ZZ"]}', false), (16, 'location', '{"states": ["OH"], "basis": "county"}', false),
    (17, 'naics', '{"prefixes": ["5415"]}', true), (18, 'naics', '{"prefixes": [5415]}', false), (19, 'naics', '{"prefixes": ["5"]}', false),
    (20, 'max_employees', '{"max": 0}', true), (21, 'max_employees', '{"max": 1.5}', false), (22, 'max_employees', '{"max": "fifty"}', false),
    (23, 'min_years', '{"years": 200}', true), (24, 'min_years', '{"years": 201}', false),
    (25, 'min_revenue', '{"cents": 100000}', true), (26, 'max_revenue', '{"cents": -1}', false),
    (27, 'certification', '{"name": "hubzone"}', true), (28, 'certification', '{"name": "sam_gov"}', false),
    (29, 'registration', '{"name": "sam_gov"}', true), (30, 'registration', '{"name": null}', false),
    (31, 'cost_share', '{"required": true}', true), (32, 'cost_share', '{"required": true, "share_pct": 25}', true),
    (33, 'cost_share', '{"share_pct": null}', false), (34, 'cost_share', '{"required": false}', false),
    (35, 'request_range', '{"ceiling_cents": 100}', false), (36, 'other', '{}', false),
    (37, 'naics', '{"prefixes": ["5415"], "note": "x"}', false), (38, 'naics', '"5415"', false), (39, null, '{}', false)
  ) v (n, k, r, want) where private.grant_rule_fits(v.k, v.r::jsonb) is distinct from v.want), null,
  'each drafted kind''s rule is checked as RULE_SCHEMAS reads it, and nothing else fits');

-- ---------------------------------------------------------------- version 1, approved by agency A

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.keep_waiting('a0', 'FA');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.keep_waiting('b0', 'FB');
reset role;
select pg_temp.as_service();
set local role service_role;
select isnt(public.grant_profile_save(pg_temp.research(15)), null::bigint, 'the worker saves version 1 of the grant''s research');
reset role;
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.waiting('a0', 'FA'), 1, 'research_waiting counts the ready research agency A has not approved');
-- carry 2: two eligibility statements staff add, one whose value fits its kind and one whose value does not
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select isnt(public.grant_profile_item_add(pg_temp.profile(1), jsonb_build_object('part', 'eligibility', 'text', 'Applicants work in computer systems design.',
    'section_id', pg_temp.section(), 'quote', 'Applicants must work in computer systems design services.',
    'value', '{"kind": "naics", "rule": {"prefixes": ["5415"]}}'::jsonb)), null::bigint, 'staff add an eligibility statement whose value fits its kind');
select isnt(public.grant_profile_item_add(pg_temp.profile(1), jsonb_build_object('part', 'eligibility', 'text', 'Firms have three years of operation.',
    'section_id', pg_temp.section(), 'quote', 'Firms must have operated for at least three full years.',
    'value', '{"kind": "min_years", "rule": {"years": -3}}'::jsonb)), null::bigint, 'and one whose value does not');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(1), jsonb_build_object('licence_checked', true, 'removed',
    jsonb_build_array(jsonb_build_object('item_id', pg_temp.item(pg_temp.profile(1), 4), 'note', 'Registration is a submission step here.'))))$$,
  'staff save agency A''s review, removing the registration statement');
reset role;
delete from grant_jobs where kind = 'recheck' and status = 'queued' and client_id in (pg_temp.client('FA'), pg_temp.client('FB'));
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile(1))$$, 'an admin of agency A approves version 1');
reset role;

select results_eq($$select i.position, i.origin, q.kind, q.rule::text, q.severity, q.review_state
                    from grant_requirements q join grant_profile_items i on i.id = q.profile_item_id
                    where q.owner_agency_id = pg_temp.agency('agency-a') and q.origin = 'document_extract' order by i.position$$,
  $$values (0, 'extract'::text, 'applicant_type'::text, '{"codes": ["23"]}'::text, 'hard'::text, 'pending'::text),
           (1, 'extract', 'location', '{"states": ["OH", "PA"]}', 'hard', 'pending'),
           (2, 'extract', 'other', '{}', 'hard', 'pending'),
           (3, 'extract', 'other', '{}', 'hard', 'pending'),
           (7, 'staff', 'naics', '{"prefixes": ["5415"]}', 'hard', 'pending'),
           (8, 'staff', 'other', '{}', 'hard', 'pending')$$,
  'approval drafts one pending rule per kept eligibility statement: an other item and a value that does not fit its kind (the worker''s or staff''s) become hard other rules; no rule for the page limit or the analysis');
select is((select count(*)::int from grant_requirements where profile_item_id = pg_temp.item(pg_temp.profile(1), 4)), 0,
  'and none for the statement agency A removed');
select is((select bool_and(q.requirement_text = i.quote and q.citation_url = 'https://grants.gov/dr-pub/nofo'
                           and q.citation_section = 'Section C. Eligibility, page 1' and q.derived_from_hash = f.opportunity_hash
                           and f.opportunity_hash = o.content_hash and q.opportunity_id = o.id and q.created_by is null and q.approved_hash is null)
           from grant_requirements q join grant_profile_items i on i.id = q.profile_item_id
           join grant_funder_profiles f on f.id = i.profile_id join grant_opportunities o on o.id = f.opportunity_id
           where q.owner_agency_id = pg_temp.agency('agency-a')), true,
  'each rule''s text is its statement''s quote, cited to the document and its section and page, derived from the grant version the research read');
select results_eq($$select c.name, j.payload ->> 'trigger' from grant_jobs j join clients c on c.id = j.client_id
                    where j.kind = 'recheck' and j.status = 'queued' and c.name in ('FA', 'FB') order by c.name$$,
  $$values ('FA'::text, 'review_approved'::text)$$,
  'the drafted rules queue the re-check of agency A''s open application on the grant, and not agency B''s');
-- carry 5: the notice reaches owners and admins of the approving agency only (never the person acting)
select results_eq($$select n.user_id::text, c.name, n.text, n.link from notifications n join clients c on c.id = n.client_id
                    where n.engine_key like 'grant_review:drafted_rules:' || pg_temp.profile(1) || ':%'$$,
  $$values ('33333333-3333-3333-3333-333333333333'::text, 'FA'::text,
            'Eligibility rules drafted from the funder research for A drafted grant are waiting for review.'::text,
            '/clients/' || pg_temp.client('FA') || '/grants/' || pg_temp.grant_id() || '/requirements')$$,
  'agency A''s owner is told the drafted rules wait; the approving admin and agency B are not');

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((public.grant_review_counts(pg_temp.client('FA')) ->> 'rules')::int, 6, 'the Review count counts the six drafted rules waiting (carry 5)');
select is(pg_temp.waiting('a0', 'FA'), 0, 'and research_waiting no longer counts the approved research');

-- ---------------------------------------------------------------- Review Focus 4: agency B approving the same public research

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.waiting('b0', 'FB'), 1, 'agency B still has the research waiting');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(1), '{"licence_checked": true}')$$, 'agency B''s staff save its review, removing nothing');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile(1))$$, 'agency B''s admin approves the same version');
select is(pg_temp.waiting('b0', 'FB'), 0, 'and agency B''s research_waiting drops');
reset role;
select results_eq($$select i.position, q.kind from grant_requirements q join grant_profile_items i on i.id = q.profile_item_id
                    where q.owner_agency_id = pg_temp.agency('agency-b') order by i.position$$,
  $$values (0, 'applicant_type'::text), (1, 'location'), (2, 'other'), (3, 'other'), (4, 'registration')$$,
  'agency B gets its own rules, from the statements it kept: the one A removed included, A''s own statements not');
select is((select count(*)::int from grant_requirements where owner_agency_id = pg_temp.agency('agency-a')), 6, 'agency A''s rules are unchanged');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*)::int from grant_requirements where origin = 'document_extract'), 6, 'agency A''s staff read only agency A''s drafted rules');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*)::int from grant_requirements where origin = 'document_extract'), 5, 'and agency B''s staff only agency B''s');

-- ---------------------------------------------------------------- the completeness review treats them as staff rules (§4.9)

reset role;
insert into grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash, sources_read, eligibility_text_resolved, outcome, reviewed_by, reviewed_at)
  select pg_temp.agency('agency-a'), o.id, o.content_hash, '[{"url": "https://grants.gov/search-results-detail/dr-pub"}]', true, 'complete',
         '55555555-5555-5555-5555-555555555555', now() - interval '1 minute'
  from grant_opportunities o where o.source_id = 'dr-pub';
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_requirement_review_approve(pg_temp.review())$$, 'GR012',
  'Approve or reject each staff or drafted rule on this grant before approving the review.', 'a pending drafted rule blocks the review''s approval (GR012)');
reset role;
delete from grant_jobs where kind = 'recheck' and status = 'queued' and client_id in (pg_temp.client('FA'), pg_temp.client('FB'));
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_requirement_decide(pg_temp.rule(0), true, null)$$, 'an admin approves a drafted rule');
reset role;
select results_eq($$select c.name, j.payload ->> 'trigger' from grant_jobs j join clients c on c.id = j.client_id
                    where j.kind = 'recheck' and j.status = 'queued' and c.name in ('FA', 'FB') order by c.name$$,
  $$values ('FA'::text, 'review_approved'::text)$$, 'deciding it queues the re-check of agency A''s open application');
select is((select q.approved_hash = o.content_hash from grant_requirements q join grant_opportunities o on o.id = q.opportunity_id where q.id = pg_temp.rule(0)),
  true, 'the rule is approved for the grant''s current version');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_requirement_decide(pg_temp.rule(1), false, 'The NOFO lists three states, not two.')$$, 'and rejects another, with a note');
reset role;
select is((select eligibility_text_resolved or outcome = 'complete' from grant_requirement_reviews where id = pg_temp.review()), false,
  'the rejection reopens agency A''s requirement review, as a rejected staff rule does');

-- ---------------------------------------------------------------- version 2: the same eligibility statements draft nothing again

select pg_temp.as_service();
set local role service_role;
select isnt(public.grant_profile_save(pg_temp.research(12)), pg_temp.profile(1), 'a page limit of 12 instead of 15 writes version 2');
reset role;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(2), jsonb_build_object('licence_checked', true, 'removed',
    jsonb_build_array(jsonb_build_object('item_id', pg_temp.item(pg_temp.profile(2), 4), 'note', 'Registration is a submission step here.'))))$$,
  'agency A''s staff review version 2 the same way');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile(2))$$, 'and an admin approves it');
reset role;
select results_eq($$select review_state, count(*)::int from grant_requirements where owner_agency_id = pg_temp.agency('agency-a') group by 1 order by 1$$,
  $$values ('approved'::text, 1), ('pending', 4), ('rejected', 1)$$,
  'approving version 2 drafts no rule agency A already has, pending or decided: the approved and the rejected one are not drafted again');
select is((select count(*)::int from notifications where engine_key like 'grant_review:drafted_rules:' || pg_temp.profile(2) || ':%'), 0,
  'and, with nothing drafted, no one is told');

-- ---------------------------------------------------------------- who calls the re-created functions

select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['public.grant_requirement_decide(bigint, boolean, text)', 'public.grant_requirement_review_approve(bigint)',
                             'public.grant_review_counts(bigint)', 'public.grant_profile_review_approve(bigint)', 'private.grant_rules_recheck()',
                             'private.grant_rule_fits(text, jsonb)']) f,
                unnest(array['anon', 'authenticated']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_profile_review_approve(bigint) authenticated', 'public.grant_requirement_decide(bigint, boolean, text) authenticated',
        'public.grant_requirement_review_approve(bigint) authenticated', 'public.grant_review_counts(bigint) authenticated'],
  'members call the four writers and the count; no API role calls the private helpers');

select * from finish();
rollback;
