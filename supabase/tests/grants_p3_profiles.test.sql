begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(111);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 22 (spec §4.4, §8, §13; Review Focus 4 and 5; task-22-carries.md): funder profiles, their statements and each agency's review.
-- Fixtures (superuser; rolled back): agency A has AA (admin) and AS (staff, assigned to the funding client FA's workspace); agency B has BA
-- (admin) and BS (staff, assigned to FB's). The funder us:t-prof (code T-PROF). Grant pr-pub is public, with 9 linked award records, and FA and
-- FB each have an application on it; pr-priv is agency A's private staff-entered grant, with FA's application. Documents: pr-pub's NOFO (a
-- grant's own federal attachment, not reviewed), a guidance page that allows 5 quoted words, agency A's note whose text is not stored, agency
-- B's own note on pr-pub, and pr-priv's NOFO.
insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('44444444-4444-4444-4444-444444444444'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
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

insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:t-prof', 'Profile Institute', 'federal_agency', 'live', 'tests');
insert into grant_funder_codes (source_key, code, funder_id) select 'grants_gov', 'T-PROF', id from grant_funders where funder_key = 'us:t-prof';
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'pr-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A public grant', 'funder_code', 'T-PROF',
  'official_url', 'https://grants.gov/search-results-detail/pr-pub', 'source_status', 'posted'));
-- fix round 1: pr-loop, a public grant with no application, for a builds_on cycle and a change of origin
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'pr-loop', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A loop grant', 'funder_code', 'T-PROF',
  'official_url', 'https://grants.gov/search-results-detail/pr-loop', 'source_status', 'posted'));
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, review_state)
  select 'staff', 'pr-priv', id, 'live', 'https://example.gov', 'A private grant', 'https://example.gov/pr-priv', 'open', 'x', 'pending'
  from agencies where name = 'agency-a';
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w join clients c on c.id = w.client_id cross join grant_opportunities o
  where o.source_id = 'pr-pub' or (o.source_id = 'pr-priv' and c.name = 'FA');

insert into grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin)
  select 'pr-aw-' || g, 'https://www.usaspending.gov/award/pr-aw-' || g, 'x', 'https://api.usaspending.gov', 'live' from generate_series(1, 9) g;
insert into grant_award_links (award_id, opportunity_id, match_level)
  select a.id, o.id, 'program' from grant_awards a, grant_opportunities o where a.source_id like 'pr-aw-%' and o.source_id = 'pr-pub';

insert into grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, licence_scope,
                                   max_quote_words, evidence_label, data_origin, retrieved_from)
  select (select id from agencies where name = v.owner), 'program', o.id, v.doc, v.title, v.url, v.lic, '17 U.S.C. 105', v.scope::text[], v.words,
         'verified', 'live', 'https://example.gov'
  from (values (null, 'pr-pub', 'nofo', 'PR NOFO', 'https://grants.gov/pr-pub/nofo', 'public_domain_us_gov', null, null),
               (null, 'pr-pub', 'guidance_page', 'PR limited page', 'https://grants.gov/pr-pub/guide', 'public_domain_us_gov', null, 5),
               ('agency-a', 'pr-pub', 'guidance_page', 'PR agency A note', 'https://example.org/pr-a-note', 'permission_on_file', '{quote}', null),
               ('agency-b', 'pr-pub', 'guidance_page', 'PR agency B note', 'https://example.org/pr-b-note', 'public_domain_us_gov', null, null),
               ('agency-a', 'pr-priv', 'nofo', 'PR private NOFO', 'https://example.gov/pr-priv/nofo', 'public_domain_us_gov', null, null),
               (null, 'pr-loop', 'nofo', 'PR loop NOFO', 'https://grants.gov/pr-loop/nofo', 'public_domain_us_gov', null, null)
       ) v (owner, src, doc, title, url, lic, scope, words)
  join grant_opportunities o on o.source_id = v.src;
-- page 2 starts at offset 200; agency A's note is quotable but its text is not stored
insert into grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, owner_agency_id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', title <> 'PR agency A note', '{0,200}',
         'https://example.gov', 'live'
  from grant_knowledge_items where title like 'PR %';
insert into grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, i.owner_agency_id, 1, 'Program rules', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'),
         case when i.title <> 'PR agency A note' then t.body end
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  join (values ('PR NOFO', 'Applications must not exceed 15 pages in length, including the project narrative. Only small businesses located in the United States may apply for this award. Applications substantially written by generative AI tools will not be accepted for review. Each applicant must describe how the project serves rural communities in the narrative.'),
               ('PR limited page', 'Applicants should read every part of this guidance page before they start the application.'),
               ('PR agency A note', 'Our agency notes that the narrative should name each partner organization in full.'),
               ('PR agency B note', 'Agency B reads this program as open to every kind of applicant in every state.'),
               ('PR private NOFO', 'Only nonprofit organizations based in the state may apply to this private program.'),
               ('PR loop NOFO', 'Only small firms in rural counties may apply for this loop program award.')) t (title, body)
    on t.title = i.title;
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title like 'PR %';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- the worker's token names no person, so no earlier member's claims stay behind for the service role's calls
create function pg_temp.as_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role": "service_role"}', true) $$;
-- security definer: these look up rows the caller may not read
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
create function pg_temp.client(p_name text) returns bigint language sql security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$
  select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.app(p_client text, p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a join public.clients c on c.id = a.client_id join public.grant_opportunities o on o.id = a.opportunity_id
  where c.name = p_client and o.source_id = p_grant;
$$;
create function pg_temp.section(p_title text) returns bigint language sql security definer as $$
  select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = p_title $$;
create function pg_temp.version(p_title text) returns bigint language sql security definer as $$
  select current_version_id from public.grant_knowledge_items where title = p_title $$;
create function pg_temp.profile(p_grant text, p_version int) returns bigint language sql security definer as $$
  select f.id from public.grant_funder_profiles f join public.grant_opportunities o on o.id = f.opportunity_id where o.source_id = p_grant and f.version = p_version $$;
create function pg_temp.item(p_profile bigint, p_position int) returns bigint language sql security definer as $$
  select id from public.grant_profile_items where profile_id = p_profile and position = p_position $$;
create function pg_temp.awards(p_n int) returns jsonb language sql security definer as $$
  select jsonb_agg(id order by id) from (select id from public.grant_awards where source_id like 'pr-aw-%' order by id limit p_n) a $$;
-- an official requirement as the worker extracts it, quoting p_title's section (offsets set by code)
create function pg_temp.req(p_pos int, p_part text, p_text text, p_title text, p_quote text, p_value jsonb default null) returns jsonb
language sql security definer as $$
  select jsonb_build_object('position', p_pos, 'origin', 'extract', 'part', p_part, 'claim_type', 'official_requirement', 'text', p_text,
    'value', p_value, 'section_id', s.id, 'quote', p_quote, 'char_start', strpos(s.text, p_quote) - 1,
    'char_end', strpos(s.text, p_quote) - 1 + char_length(p_quote), 'page', 1, 'occurrences', 1, 'support', 'code')
  from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = p_title;
$$;
-- a pattern over p_ids, its m their count, as code writes it
create function pg_temp.pattern(p_pos int, p_ids jsonb) returns jsonb language sql as $$
  select jsonb_build_object('position', p_pos, 'origin', 'code', 'part', 'historical_award', 'claim_type', 'historical_pattern',
    'text', 'In the award records retrieved, 4 had a recipient recorded as a nonprofit organization.', 'award_ids', p_ids, 'n', 4,
    'value', jsonb_build_object('pattern_kind', 'recipient_class_share',
                                'query', jsonb_build_object('listings', '[]'::jsonb, 'fiscal_years', '[]'::jsonb, 'filters', '{}'::jsonb),
                                'm', jsonb_array_length(p_ids), 'n', 4, 'numbers', '{}'::jsonb, 'capped', false));
$$;
create function pg_temp.analysis(p_pos int, p_claim text, p_part text, p_text text, p_on jsonb) returns jsonb language sql as $$
  select jsonb_build_object('position', p_pos, 'origin', 'infer', 'part', p_part, 'claim_type', p_claim, 'text', p_text,
                            'builds_on_positions', p_on, 'confidence', 'medium');
$$;
-- the research on p_grant, asked for by AS for the client FA
create function pg_temp.research(p_grant text, p_items jsonb,
  p_hashes jsonb default '["1111111111111111111111111111111111111111111111111111111111111111"]') returns jsonb
language sql security definer as $$
  select jsonb_build_object('opportunity_id', pg_temp.grant_id(p_grant), 'data_origin', 'live', 'items', p_items,
    'source_version_ids', jsonb_build_array(pg_temp.version(case p_grant when 'pr-pub' then 'PR NOFO' when 'pr-loop' then 'PR loop NOFO' else 'PR private NOFO' end)),
    'source_text_hashes', p_hashes, 'sections_read', 1, 'sections_total', 1, 'as_of', '2026-11-18', 'client_id', pg_temp.client('FA'),
    'requested_by', '55555555-5555-5555-5555-555555555555');
$$;
-- pr-pub's seven statements; p_pages is the page limit's value. 3 builds on 1, and 4 on 3.
create function pg_temp.pub_items(p_pages int) returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.req(0, 'submission_rule', 'Applications have a page limit.', 'PR NOFO', 'Applications must not exceed 15 pages in length',
                jsonb_build_object('kind', 'page_limit', 'number', p_pages, 'unit', 'pages', 'name', null, 'doc_kind', null)),
    pg_temp.req(1, 'eligibility', 'Only small businesses in the United States may apply.', 'PR NOFO',
                'Only small businesses located in the United States may apply for this award', '{"kind": "applicant_type", "rule": {"any_of": ["small_business"]}}'),
    pg_temp.pattern(2, pg_temp.awards(9)),
    pg_temp.analysis(3, 'reasonable_analysis', 'priority', 'The program appears aimed at small firms.', '[1]'),
    pg_temp.analysis(4, 'missing_evidence', 'criterion', 'How small firms are scored is not stated.', '[3]'),
    pg_temp.req(5, 'ai_use_rule', 'The funder does not accept applications substantially written by AI.', 'PR NOFO',
                'Applications substantially written by generative AI tools will not be accepted for review'),
    jsonb_build_object('position', 6, 'origin', 'code', 'part', 'criterion', 'claim_type', 'missing_evidence',
                       'text', 'This funder publishes no scoring criteria in the documents read (PR NOFO).'));
$$;
create function pg_temp.positions(p_profile bigint, p_agency bigint default null) returns int[] language sql as $$
  select array_agg(position order by position) from public.grant_profile_visible_items(p_profile, p_agency);
$$;
grant execute on function pg_temp.as_user(text), pg_temp.as_service(), pg_temp.agency(text), pg_temp.client(text), pg_temp.grant_id(text), pg_temp.app(text, text),
  pg_temp.section(text), pg_temp.version(text), pg_temp.profile(text, int), pg_temp.item(bigint, int), pg_temp.awards(int),
  pg_temp.req(int, text, text, text, text, jsonb), pg_temp.pattern(int, jsonb), pg_temp.analysis(int, text, text, text, jsonb),
  pg_temp.research(text, jsonb, jsonb), pg_temp.pub_items(int), pg_temp.positions(bigint, bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- the tables (F4, P7)

select col_not_null('public', 'grant_funder_profiles', 'inputs_hash', 'a profile''s inputs_hash is not null');
select col_not_null('public', 'grant_funder_profiles', 'data_origin', 'a profile''s data_origin is not null');
select col_not_null('public', 'grant_funder_profiles', 'source_version_ids', 'a profile names the document versions it read (its source rows)');
select col_not_null('public', 'grant_profile_items', 'profile_id', 'a statement''s profile is not null');
select col_not_null('public', 'grant_profile_reviews', 'profile_id', 'a review''s profile is not null');
select col_not_null('public', 'grant_profile_reviews', 'inputs_hash', 'a review names the version it read');
select is((select array_agg(has_table_privilege(r, t, x)) from unnest(array['public.grant_funder_profiles', 'public.grant_profile_items',
             'public.grant_profile_reviews']) t, unnest(array['authenticated', 'service_role']) r, unnest(array['insert', 'update', 'delete']) x),
  array_fill(false, array[18]), 'no role inserts, updates or deletes the three tables: only their functions write');
select is(array[
    has_function_privilege('service_role', 'public.grant_profile_save(jsonb)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_save(jsonb)', 'execute'),
    has_function_privilege('service_role', 'public.grant_profile_supersede(bigint)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_supersede(bigint)', 'execute'),
    has_function_privilege('service_role', 'public.grant_profile_approved_for(bigint, bigint)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_approved_for(bigint, bigint)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_review_save(bigint, jsonb)', 'execute'),
    has_function_privilege('service_role', 'public.grant_profile_review_save(bigint, jsonb)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_review_approve(bigint)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_item_add(bigint, jsonb)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_item_remove(bigint, text)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_visible_items(bigint, bigint)', 'execute'),
    has_function_privilege('service_role', 'public.grant_profile_visible_items(bigint, bigint)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_current(bigint)', 'execute'),
    has_function_privilege('service_role', 'public.grant_profile_current(bigint)', 'execute'),
    has_function_privilege('authenticated', 'public.grant_profile_item_search(text, jsonb, integer)', 'execute'),
    has_function_privilege('anon', 'public.grant_profile_visible_items(bigint, bigint)', 'execute')],
  array[true, false, true, false, true, false, true, false, true, true, true, true, true, true, true, true, false],
  'the worker''s writers and grant_profile_approved_for are the service role''s, the review writers are members'', the readers both''s');
-- fix round 2 (re-review N-1, N-2): the review save locks the profile before it writes, so an add or a removal cannot interleave with it (a
-- concurrency test is not practical here; the lock is read from the body)
select ok(pg_get_functiondef('public.grant_profile_review_save(bigint, jsonb)'::regprocedure)
            ~ 'perform 1 from public\.grant_funder_profiles f where f\.id = v_prof\.id for share;[^$]*insert into public\.grant_profile_reviews',
  'the review save takes a share lock on the profile before it inserts or updates the review');

-- ---------------------------------------------------------------- what the save refuses (service role)

select pg_temp.as_service();
set local role service_role;
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', pg_temp.pub_items(15)) || '{"data_origin": "fixture"}')$$,
  'GR008', null, 'a fixture profile written without the seed flag is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(pg_temp.req(0, 'eligibility', 'Small businesses may apply.',
    'PR NOFO', 'Only small businesses located in the United States may apply for this award') - 'quote')))$$,
  '23514', 'new row for relation "grant_profile_items" violates check constraint "grant_profile_items_requirement_check"',
  'an official requirement without a quote is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(pg_temp.pattern(0, pg_temp.awards(2)))))$$,
  '23514', 'new row for relation "grant_profile_items" violates check constraint "grant_profile_items_pattern_check"',
  'a pattern over two award records is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(pg_temp.pattern(0, pg_temp.awards(9) || pg_temp.awards(1)))))$$,
  '23514', 'new row for relation "grant_profile_items" violates check constraint "grant_profile_items_pattern_check"',
  'a pattern with a repeated award id is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(pg_temp.pattern(0, pg_temp.awards(9)) || '{"origin": "infer"}')))$$,
  '23514', null, 'a pattern the model wrote (origin infer) is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(pg_temp.pattern(0, pg_temp.awards(5)))))$$,
  '23514', 'A pattern is computed over every award record linked to the grant, never a selection.',
  'a pattern over 5 of the grant''s 9 linked award records is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(
    pg_temp.req(0, 'eligibility', 'Only small businesses in the United States may apply.', 'PR NOFO', 'Only small businesses located in the United States may apply for this award'),
    pg_temp.req(1, 'priority', 'The program favours firms in the United States.', 'PR NOFO', 'Only small businesses located in the United States may apply for this award')
      || '{"claim_type": "reasonable_analysis", "builds_on_positions": [0], "confidence": "low"}')))$$,
  '23514', 'new row for relation "grant_profile_items" violates check constraint "grant_profile_items_origin_label_check"',
  'an extracted statement labelled as analysis is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(
    pg_temp.req(0, 'eligibility', 'Only small businesses in the United States may apply.', 'PR NOFO', 'Only small businesses located in the United States may apply for this award'),
    pg_temp.analysis(1, 'reasonable_analysis', 'priority', 'An analysis that rests on nothing.', '[]'))))$$,
  '23514', 'new row for relation "grant_profile_items" violates check constraint "grant_profile_items_analysis_check"',
  'an analysis that builds on nothing is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(jsonb_build_object('position', 0, 'origin', 'code',
    'part', 'historical_award', 'claim_type', 'verified_fact', 'text', 'One award record was found.'))))$$,
  '23514', 'new row for relation "grant_profile_items" violates check constraint "grant_profile_items_fact_check"',
  'a verified fact with no award record is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(pg_temp.analysis(0, 'reasonable_analysis', 'priority',
    'An analysis of a statement that is not there.', '[7]'))))$$,
  '22023', 'An item builds only on other items of the same research.', 'an analysis must build on statements of the same save');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(pg_temp.req(0, 'application_instruction',
    'Read the whole guidance page first.', 'PR limited page', 'Applicants should read every part of this guidance page'))))$$,
  'GR032', null, 'a quote longer than its document''s 5-word limit is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(pg_temp.req(0, 'eligibility',
    'Every kind of applicant may apply.', 'PR agency B note', 'Agency B reads this program as open to every kind of applicant'))))$$,
  '22023', 'A quote must come from the grant''s own or a shared official document.',
  'shared research never quotes an agency''s private document (Review Focus 4)');
-- fix round 1 (M-5): the unclear items' quotes are held to the same licence; (M-4) the versions read are real ones of this grant's documents
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', jsonb_build_array(pg_temp.req(0, 'submission_rule', 'Applications have a page limit.',
    'PR NOFO', 'Applications must not exceed 15 pages in length'))) || jsonb_build_object('unclear_items', jsonb_build_array(jsonb_build_object(
    'part', 'application_instruction', 'text', 'Read the whole guidance page first.', 'quote', 'Applicants should read every part of this guidance page',
    'section_id', pg_temp.section('PR limited page'), 'answer', 'unclear'))))$$,
  'GR032', null, 'an unclear item''s quote over its document''s 5-word limit is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', pg_temp.pub_items(15)) || '{"source_version_ids": []}')$$,
  '22023', 'Funder research names the versions it read of the grant''s own and its funder''s documents.', 'research that read no document version is refused');
select throws_ok($$select public.grant_profile_save(pg_temp.research('pr-pub', pg_temp.pub_items(15))
    || jsonb_build_object('source_version_ids', jsonb_build_array(pg_temp.version('PR NOFO'), pg_temp.version('PR private NOFO'))))$$,
  '22023', 'Funder research names the versions it read of the grant''s own and its funder''s documents.',
  'a version of another grant''s document is refused');

-- ---------------------------------------------------------------- version 1

select isnt(public.grant_profile_save(pg_temp.research('pr-pub', pg_temp.pub_items(15))), null::bigint, 'the worker saves the grant''s research');
reset role;
select results_eq($$select f.version, f.status, f.inputs_hash = private.grant_profile_inputs_hash(f.id),
                           f.funder_id = (select id from grant_funders where funder_key = 'us:t-prof'), f.owner_agency_id is null,
                           (select count(*)::int from grant_profile_items i where i.profile_id = f.id)
                    from grant_funder_profiles f where f.id = pg_temp.profile('pr-pub', 1)$$,
  $$values (1, 'ready'::text, true, true, true, 7)$$,
  'version 1 is ready with its seven statements and its funder, and its inputs_hash is grant_profile_inputs_hash''s');
select results_eq($$select position, builds_on from grant_profile_items where profile_id = pg_temp.profile('pr-pub', 1) and cardinality(builds_on) > 0
                    order by position$$,
  $$values (3, array[pg_temp.item(pg_temp.profile('pr-pub', 1), 1)]), (4, array[pg_temp.item(pg_temp.profile('pr-pub', 1), 3)])$$,
  'builds_on holds the ids of the statements at the positions it named');
select results_eq($$select n.user_id::text, c.name, n.text, n.link from notifications n join clients c on c.id = n.client_id
                    where n.engine_key like 'grant_profile_ready:' || pg_temp.profile('pr-pub', 1) || ':%' order by c.name, n.user_id$$,
  $$values ('55555555-5555-5555-5555-555555555555'::text, 'FA'::text, 'Funder research for A public grant is ready to review'::text,
            '/clients/' || pg_temp.client('FA') || '/grants/' || pg_temp.grant_id('pr-pub') || '/research'),
           ('77777777-7777-7777-7777-777777777777', 'FB', 'Funder research for A public grant is ready to review',
            '/clients/' || pg_temp.client('FB') || '/grants/' || pg_temp.grant_id('pr-pub') || '/research')$$,
  'the requester and the assigned staff of each open application on the public grant are told, each under their own client');

-- ---------------------------------------------------------------- review and approval (H1)

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile('pr-pub', 1), '{"licence_checked": true}')$$,
  'staff save the review of version 1, ticking that each source is the funder''s own');
select throws_ok($$select public.grant_profile_review_approve(pg_temp.profile('pr-pub', 1))$$, 'GR004', null, 'staff cannot approve it');
reset role;
select is(private.grant_knowledge_retrievable((select i from grant_knowledge_items i where title = 'PR NOFO'), pg_temp.agency('agency-a')), false,
  'the grant''s own NOFO is not yet reviewed for agency A');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile('pr-pub', 1))$$, 'an admin approves it');
reset role;
select pg_temp.as_service();
set local role service_role;
select is(array[public.grant_profile_approved_for(pg_temp.profile('pr-pub', 1), pg_temp.agency('agency-a')),
                public.grant_profile_approved_for(pg_temp.profile('pr-pub', 1), pg_temp.agency('agency-b'))], array[true, false],
  'version 1 is approved for agency A, not for agency B');
reset role;
select results_eq($$select n.user_id::text, c.name, n.text from notifications n join clients c on c.id = n.client_id
                    where n.engine_key like 'grant_profile_approved:' || pg_temp.profile('pr-pub', 1) || ':%'$$,
  $$values ('55555555-5555-5555-5555-555555555555'::text, 'FA'::text, 'Funder research for A public grant is approved'::text)$$,
  'the approval tells the assigned staff of agency A''s open applications, and no one in agency B');
select is(array[private.grant_knowledge_retrievable((select i from grant_knowledge_items i where title = 'PR NOFO'), pg_temp.agency('agency-a')),
                private.grant_knowledge_retrievable((select i from grant_knowledge_items i where title = 'PR NOFO'), pg_temp.agency('agency-b'))],
  array[true, false], 'the NOFO counts as reviewed for agency A once its approved review covers the version with the licence ticked');

-- ---------------------------------------------------------------- Review Focus 5: what changed and what did not

select pg_temp.as_service();
set local role service_role;
select is(public.grant_profile_save(pg_temp.research('pr-pub', pg_temp.pub_items(15), '["2222222222222222222222222222222222222222222222222222222222222222"]')),
  pg_temp.profile('pr-pub', 1), 'the same statements with new source hashes write no new version');
select is(public.grant_profile_approved_for(pg_temp.profile('pr-pub', 1), pg_temp.agency('agency-a')), true, 'and the approval stands');
reset role;
select results_eq($$select count(*)::int, min(source_text_hashes[1]) from grant_funder_profiles where opportunity_id = pg_temp.grant_id('pr-pub')$$,
  $$values (1, '2222222222222222222222222222222222222222222222222222222222222222'::text)$$, 'one version, which holds the new source hashes');
-- fix round 1 (M-9): a run that changed nothing still tells the person who asked for it, and no one else
select results_eq($$select n.user_id::text, c.name, n.text, n.link from notifications n join clients c on c.id = n.client_id
                    where n.engine_key like 'grant_profile_unchanged:' || pg_temp.profile('pr-pub', 1) || ':%'$$,
  $$values ('55555555-5555-5555-5555-555555555555'::text, 'FA'::text, 'Funder research for A public grant was checked again; nothing changed'::text,
            '/clients/' || pg_temp.client('FA') || '/grants/' || pg_temp.grant_id('pr-pub') || '/research')$$,
  'the requester is told the research was checked again and nothing changed');
select pg_temp.as_service();
set local role service_role;
select isnt(public.grant_profile_save(pg_temp.research('pr-pub', pg_temp.pub_items(12))), pg_temp.profile('pr-pub', 1),
  'a page limit of 12 instead of 15 writes a new version');
select is(array[public.grant_profile_approved_for(pg_temp.profile('pr-pub', 2), pg_temp.agency('agency-a')),
                public.grant_profile_approved_for(pg_temp.profile('pr-pub', 1), pg_temp.agency('agency-a'))], array[false, false],
  'the approval no longer counts: version 2 is not approved, and version 1 is no longer current');
select is(public.grant_profile_current(pg_temp.grant_id('pr-pub')), pg_temp.profile('pr-pub', 2), 'version 2 is the grant''s current research');
reset role;
select is((select status from grant_funder_profiles where id = pg_temp.profile('pr-pub', 1)), 'superseded', 'version 1 is superseded');
select is(private.grant_knowledge_retrievable((select i from grant_knowledge_items i where title = 'PR NOFO'), pg_temp.agency('agency-a')), false,
  'the NOFO waits for the review of version 2');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_profile_review_approve(pg_temp.profile('pr-pub', 1))$$, 'GR033', null,
  'approving the review of version 1 after the research changed raises GR033');

-- ---------------------------------------------------------------- statements staff add

select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select isnt(public.grant_profile_item_add(pg_temp.profile('pr-pub', 2), jsonb_build_object('part', 'application_instruction',
    'text', 'The narrative must describe service to rural communities.', 'section_id', pg_temp.section('PR NOFO'),
    'quote', 'EACH applicant must describe how the project  serves rural communities in the narrative.')), null::bigint,
  'staff add a statement the worker missed, quoting the NOFO');
reset role;
select results_eq($$select i.origin, i.owner_agency_id = pg_temp.agency('agency-a'), i.support, i.quote,
                           substr(s.text, i.char_start - s.char_start + 1, i.char_end - i.char_start) = i.quote, i.page
                    from grant_profile_items i join grant_knowledge_sections s on s.id = i.section_id
                    where i.profile_id = pg_temp.profile('pr-pub', 2) and i.position = 7$$,
  $$values ('staff'::text, true, 'code'::text, 'Each applicant must describe how the project serves rural communities in the narrative.'::text, true, 2)$$,
  'the statement is agency A''s, its quote the document''s own words at their offsets, on page 2');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-pub', 2), jsonb_build_object('part', 'application_instruction',
    'text', 'The narrative must describe service to urban communities.', 'section_id', pg_temp.section('PR NOFO'),
    'quote', 'Each applicant must describe how the project serves urban communities in the narrative.'))$$,
  'GR031', null, 'a quote with one changed word raises GR031');
-- fix round 1 (M-5): the quote minimums (QUOTE_MIN_CHARS 30, QUOTE_MIN_WORDS 4) and the document's word limit
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-pub', 2), jsonb_build_object('part', 'application_instruction',
    'text', 'Each applicant describes the project.', 'section_id', pg_temp.section('PR NOFO'), 'quote', 'Each applicant must describe'))$$,
  'GR031', null, 'a quote of 28 characters raises GR031');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-pub', 2), jsonb_build_object('part', 'restriction',
    'text', 'AI-written applications are limited.', 'section_id', pg_temp.section('PR NOFO'), 'quote', 'Applications substantially written'))$$,
  'GR031', null, 'a quote of 3 words raises GR031');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-pub', 2), jsonb_build_object('part', 'application_instruction',
    'text', 'Read the whole guidance page first.', 'section_id', pg_temp.section('PR limited page'),
    'quote', 'Applicants should read every part of this guidance page'))$$,
  'GR032', null, 'a quote over its document''s 5-word limit raises GR032');
select isnt(public.grant_profile_item_add(pg_temp.profile('pr-pub', 2), jsonb_build_object('part', 'application_instruction',
    'text', 'The narrative names each partner in full.', 'section_id', pg_temp.section('PR agency A note'),
    'quote', 'the narrative should name each partner organization in full')), null::bigint,
  'a statement from a document whose text is not stored is saved');
reset role;
select is((select support from grant_profile_items where profile_id = pg_temp.profile('pr-pub', 2) and position = 8), 'staff',
  'with support staff, since its quote could not be checked');
select is(private.grant_profile_inputs_hash(pg_temp.profile('pr-pub', 2)), (select inputs_hash from grant_funder_profiles where id = pg_temp.profile('pr-pub', 2)),
  'an agency''s own statements are not part of inputs_hash, so they void no other agency''s approval');

-- ---------------------------------------------------------------- what each agency sees

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile('pr-pub', 2), 1), 'The quote limits who may apply; it is a rule.')$$,
  'staff remove the eligibility statement with a note');
select is(pg_temp.positions(pg_temp.profile('pr-pub', 2)), array[0, 2, 5, 6, 7, 8],
  'for agency A the removed statement is hidden, and so are the analysis built on it and the note built on that analysis');
select is(pg_temp.positions(pg_temp.profile('pr-pub', 2), pg_temp.agency('agency-b')), null::int[], 'a member naming another agency gets nothing');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.positions(pg_temp.profile('pr-pub', 2)), array[0, 1, 2, 3, 4, 5, 6], 'agency B sees every worker statement and none of agency A''s own');
select is(array[(select count(*)::int from grant_profile_reviews), (select count(*)::int from grant_profile_items where owner_agency_id is not null)],
  array[0, 0], 'agency B reads neither agency A''s review (its removed list) nor its statements');
select throws_ok($$select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile('pr-pub', 2), 7), 'Not ours.')$$, 'P0002', null,
  'agency B cannot remove agency A''s statement');
select throws_ok($$select public.grant_profile_review_save(pg_temp.profile('pr-pub', 2), jsonb_build_object('removed', jsonb_build_array(
    jsonb_build_object('item_id', pg_temp.item(pg_temp.profile('pr-pub', 2), 7), 'note', 'Not ours.'))))$$, '22023', null,
  'nor list it in its own review');
reset role;
select pg_temp.as_service();
set local role service_role;
select is(pg_temp.positions(pg_temp.profile('pr-pub', 2), pg_temp.agency('agency-a')), array[0, 2, 5, 6, 7, 8],
  'the service role naming agency A gets what agency A sees, its removals hidden');
select is(pg_temp.positions(pg_temp.profile('pr-pub', 2), pg_temp.agency('agency-b')), array[0, 1, 2, 3, 4, 5, 6], 'naming agency B, what agency B sees');
select is(pg_temp.positions(pg_temp.profile('pr-pub', 2)), null::int[], 'naming no agency, nothing');
reset role;

-- ---------------------------------------------------------------- a reviewer cannot remove an AI-use rule

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.grant_ai_rule_record(jsonb_build_object('opportunity_id', pg_temp.grant_id('pr-pub'), 'agency_id', pg_temp.agency('agency-a'),
  'rule', 'no_substantial_ai', 'section_id', pg_temp.section('PR NOFO'),
  'quote', 'Applications substantially written by generative AI tools will not be accepted for review'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.grant_ai_rule_approve((select max(r.id) from grant_ai_use_rules r where r.opportunity_id = pg_temp.grant_id('pr-pub')));
select is((select s.scope || ' ' || s.rule from public.grant_ai_drafting_scope(pg_temp.app('FA', 'pr-pub')) s),
  'strategy_outline_review_only no_substantial_ai', 'agency A''s approved AI-use rule limits drafting');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile('pr-pub', 2), 5), 'Recorded as the AI rule instead.')$$,
  'staff remove the AI-use pointer statement');
select is((select s.scope || ' ' || s.rule from public.grant_ai_drafting_scope(pg_temp.app('FA', 'pr-pub')) s),
  'strategy_outline_review_only no_substantial_ai', 'the rule still holds: removing its pointer changes no AI-use rule');

-- ---------------------------------------------------------------- the search: only research the agency approved

-- Task 28a fix round 1 (ruling T28a-a I-A): a statement is removed only with Remove (grant_profile_item_remove), never in a review save
select throws_ok($$select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile('pr-pub', 2), 1), 'The applicant SSN 123-45-6789 is wrong.')$$,
  'CR020', null, 'a removal note holding an SSN is refused');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile('pr-pub', 2), '{"licence_checked": true}')$$,
  'staff save the review of version 2; both removals made with Remove stand');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile('pr-pub', 2))$$, 'an admin approves version 2');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from public.grant_profile_item_search('page limit', '{}')), 0,
  'agency B, which has not approved the research, finds none of its statements');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select array_agg(item_id) from public.grant_profile_item_search('page limit', '{}')), array[pg_temp.item(pg_temp.profile('pr-pub', 2), 0)],
  'agency A finds the page-limit statement of the research it approved');
select is((select count(*)::int from public.grant_profile_item_search('small firms', '{}')), 0,
  'but not a removed statement, nor the analysis built on it');
select results_eq($$select title, source_url, headline from public.grant_profile_item_search('rural', '{"part": ["application_instruction"]}')$$,
  $$values ('PR NOFO'::text, 'https://grants.gov/pr-pub/nofo'::text, 'The narrative must describe service to ' || chr(2) || 'rural' || chr(3) || ' communities.')$$,
  'a hit names its document and its official page, with the matched words marked');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.grant_profile_item_add(pg_temp.profile('pr-pub', 2), jsonb_build_object('part', 'submission_rule',
  'text', 'The page limit includes the project narrative.', 'section_id', pg_temp.section('PR NOFO'),
  'quote', 'Applications must not exceed 15 pages in length, including the project narrative.'));
reset role;
select pg_temp.as_service();
set local role service_role;
select is(public.grant_profile_approved_for(pg_temp.profile('pr-pub', 2), pg_temp.agency('agency-a')), false,
  'a statement added after approval clears it until an owner or admin approves again');
reset role;

-- ---------------------------------------------------------------- fix round 1 (I-1): approval sees every staff change since the save

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_profile_review_approve(pg_temp.profile('pr-pub', 2))$$, 'GR033', null,
  'approving after a statement was added since the review was saved raises GR033');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile('pr-pub', 2), '{"licence_checked": true}')$$,
  'staff save the review again, now with the added statement in view');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile('pr-pub', 2))$$, 'and the admin approves it');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile('pr-pub', 2), 9), 'The page limit statement says this already.')$$,
  'staff remove a statement after the approval');
reset role;
select pg_temp.as_service();
set local role service_role;
select is(public.grant_profile_approved_for(pg_temp.profile('pr-pub', 2), pg_temp.agency('agency-a')), false, 'removing a statement clears the approval');
reset role;
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_profile_review_approve(pg_temp.profile('pr-pub', 2))$$, 'GR033', null,
  'approving after a removal since the review was saved raises GR033');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile('pr-pub', 2), '{"licence_checked": true}')$$,
  'staff save the review again; the removal stands');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile('pr-pub', 2))$$, 'the admin approves the saved review again');
reset role;
select pg_temp.as_service();
set local role service_role;
select is(public.grant_profile_approved_for(pg_temp.profile('pr-pub', 2), pg_temp.agency('agency-a')), true, 're-approval after a clear counts');
reset role;

-- ---------------------------------------------------------------- fix round 1 (M-6): each agency numbers its own statements

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select isnt(public.grant_profile_item_add(pg_temp.profile('pr-pub', 2), jsonb_build_object('part', 'application_instruction',
    'text', 'The narrative must describe service to rural communities.', 'section_id', pg_temp.section('PR NOFO'),
    'quote', 'Each applicant must describe how the project serves rural communities in the narrative.')), null::bigint,
  'agency B adds its own statement');
reset role;
select is((select position from grant_profile_items where profile_id = pg_temp.profile('pr-pub', 2) and owner_agency_id = pg_temp.agency('agency-b')), 7,
  'it takes the position after the worker''s statements, whatever agency A added, so no gap tells B what A did');

-- ---------------------------------------------------------------- an agency's private grant

select pg_temp.as_service();
set local role service_role;
select isnt(public.grant_profile_save(pg_temp.research('pr-priv', jsonb_build_array(pg_temp.req(0, 'eligibility', 'Only nonprofits in the state may apply.',
    'PR private NOFO', 'Only nonprofit organizations based in the state may apply')))), null::bigint, 'the worker saves research on agency A''s private grant');
reset role;
select results_eq($$select n.user_id::text, c.name from notifications n join clients c on c.id = n.client_id
                    where n.engine_key like 'grant_profile_ready:' || pg_temp.profile('pr-priv', 1) || ':%'$$,
  $$values ('55555555-5555-5555-5555-555555555555'::text, 'FA'::text)$$, 'its notice reaches agency A only');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile('pr-priv', 1), '{"licence_checked": true}')$$, 'agency A reviews it');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(array[(select count(*)::int from grant_funder_profiles where opportunity_id = pg_temp.grant_id('pr-priv')),
                (select count(*)::int from grant_profile_items where profile_id = pg_temp.profile('pr-priv', 1)),
                (select count(*)::int from grant_profile_reviews where profile_id = pg_temp.profile('pr-priv', 1)),
                coalesce(cardinality(pg_temp.positions(pg_temp.profile('pr-priv', 1))), 0)],
  array[0, 0, 0, 0], 'agency B reads no profile, statement or review of agency A''s private grant');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-priv', 1), jsonb_build_object('part', 'eligibility', 'text', 'x',
    'section_id', pg_temp.section('PR private NOFO'), 'quote', 'Only nonprofit organizations based in the state may apply'))$$,
  'P0002', null, 'agency B cannot add to it');
select throws_ok($$select public.grant_profile_review_save(pg_temp.profile('pr-priv', 1), '{"licence_checked": true}')$$, 'P0002', null,
  'nor review it');
select throws_ok($$select public.grant_profile_review_approve(pg_temp.profile('pr-priv', 1))$$, 'P0002', null, 'nor approve it');
select is(public.grant_profile_current(pg_temp.grant_id('pr-priv')), null::bigint, 'and finds no current research for it');
reset role;

-- ---------------------------------------------------------------- fix round 1 (M-5): a change of origin, and a builds_on cycle

create function pg_temp.loop_items() returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.req(0, 'eligibility', 'Only small firms in rural counties may apply.', 'PR loop NOFO', 'Only small firms in rural counties may apply'),
    pg_temp.analysis(1, 'reasonable_analysis', 'priority', 'One reading of who the program serves.', '[0, 2]'),
    pg_temp.analysis(2, 'reasonable_analysis', 'priority', 'Another reading that rests on the first.', '[1]'));
$$;
grant execute on function pg_temp.loop_items() to authenticated, service_role;
select pg_temp.as_service();
set local role service_role;
select public.grant_profile_save(pg_temp.research('pr-loop', pg_temp.loop_items()));
select isnt(public.grant_profile_save(pg_temp.research('pr-loop', pg_temp.loop_items()) || '{"data_origin": "simulated"}'), pg_temp.profile('pr-loop', 1),
  'the same statements from a simulated run write a new version (they never carry a live approval)');
select is((select data_origin from grant_funder_profiles where id = public.grant_profile_current(pg_temp.grant_id('pr-loop'))), 'simulated',
  'and the current version is the simulated one');
reset role;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile('pr-loop', 2), 1), 'A reading that rests on itself.')$$,
  'staff remove one analysis of a pair that build on each other');
select is(pg_temp.positions(pg_temp.profile('pr-loop', 2)), array[0], 'the walk through the cycle ends, and both analyses are hidden');
reset role;

-- ---------------------------------------------------------------- Task 28b: the one quote rule (T19-c, T22 M-3, T20 M-11)

-- a page of pr-loop whose first plain match of the quote is inside "Ineligible", and that writes 1,500
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', o.id, 'guidance_page', 'PR loop page', 'https://grants.gov/pr-loop/page', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://example.gov'
  from grant_opportunities o where o.source_id = 'pr-loop';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live' from grant_knowledge_items where title = 'PR loop page';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, 1, 'Who may apply', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (values ('Ineligible applicants include for-profit firms in every county. Eligible applicants include for-profit firms in every county of the state. Firms with up to 1,500 employees may apply for this program.')) t (body)
  where i.title = 'PR loop page';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'PR loop page';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select isnt(public.grant_profile_item_add(pg_temp.profile('pr-loop', 2), jsonb_build_object('part', 'eligibility',
    'text', 'Eligible applicants include for-profit firms in every county.', 'section_id', pg_temp.section('PR loop page'),
    'quote', 'eligible applicants include for-profit firms in every county')), null::bigint,
  'staff add a statement whose quote a plain search first finds inside "Ineligible"');
reset role;
select results_eq($$select i.quote, i.char_start - s.char_start = strpos(s.text, 'Eligible applicants') - 1, i.char_end - i.char_start, i.support
                    from grant_profile_items i join grant_knowledge_sections s on s.id = i.section_id
                    where i.profile_id = pg_temp.profile('pr-loop', 2) and i.section_id = pg_temp.section('PR loop page')$$,
  $$values ('Eligible applicants include for-profit firms in every county'::text, true, 60, 'code'::text)$$,
  'it stores the matcher''s offset, the whole word, and the document''s own words there, never the hit inside "Ineligible"');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-loop', 2), jsonb_build_object('part', 'eligibility',
    'text', 'Firms with 500 employees may apply.', 'section_id', pg_temp.section('PR loop page'), 'quote', '500 employees may apply for this program'))$$,
  'GR031', null, 'a quote found only as the end of 1,500 raises GR031');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-loop', 2), jsonb_build_object('part', 'eligibility',
    'text', 'Up to ten for-profit firms in every county may apply.', 'section_id', pg_temp.section('PR loop page'),
    'quote', 'Eligible applicants include for-profit firms in every county'))$$,
  '22023', 'Every number and number word in the statement must be written in its quote.', 'a statement saying a number word its quote does not write is refused');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-loop', 2), jsonb_build_object('part', 'eligibility',
    'text', 'Firms with up to 2,500 employees may apply.', 'section_id', pg_temp.section('PR loop page'),
    'quote', 'Firms with up to 1,500 employees may apply for this program.'))$$,
  '22023', 'Every number and number word in the statement must be written in its quote.', 'and so is one saying a number its quote does not write');
reset role;

-- ---------------------------------------------------------------- Task 42a (Gate 3C I-6, eval gap 3): no customer's name in shared research

-- FA's company is K-FA, and its confirmed legal name Harbor Mills Cooperative; a pr-loop page names Harbor Mills as a past recipient (a
-- public record, E7's case). FB is agency B's customer, so agency A's statement may name it.
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
  select w.client_id, w.id, 'legal_name', 'Harbor Mills Cooperative', '"Harbor Mills Cooperative"', 'staff_entry', 'confirmed',
         '22222222-2222-2222-2222-222222222222', now(), 'Seen on the filing'
  from grant_workspaces w join clients c on c.id = w.client_id where c.name = 'FA';
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', o.id, 'guidance_page', 'PR loop awards', 'https://grants.gov/pr-loop/awards', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://example.gov'
  from grant_opportunities o where o.source_id = 'pr-loop';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live' from grant_knowledge_items where title = 'PR loop awards';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, 1, 'Past awards', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (values ('Past recipients include Harbor Mills Cooperative of Kansas, which received an award in 2024 for grain storage. Firms of any size in rural counties may apply.')) t (body)
  where i.title = 'PR loop awards';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'PR loop awards';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-loop', 2), jsonb_build_object('part', 'eligibility',
    'text', 'Harbor Mills Cooperative may apply.', 'section_id', pg_temp.section('PR loop awards'),
    'quote', 'Firms of any size in rural counties may apply.'))$$,
  'GR053', 'Write only what the funder''s document says. This statement names one of your customers.',
  'a statement naming a customer''s confirmed legal name that its quote does not is refused (GR053)');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-loop', 2), jsonb_build_object('part', 'eligibility',
    'text', 'Firms such as K-FA in rural counties may apply.', 'section_id', pg_temp.section('PR loop awards'),
    'quote', 'Firms of any size in rural counties may apply.'))$$,
  'GR053', null, 'and one naming a customer''s company');
select isnt(public.grant_profile_item_add(pg_temp.profile('pr-loop', 2), jsonb_build_object('part', 'eligibility',
    'text', 'Harbor Mills Cooperative received an award in 2024.', 'section_id', pg_temp.section('PR loop awards'),
    'quote', 'Past recipients include Harbor Mills Cooperative of Kansas, which received an award in 2024')), null::bigint,
  'a public record may name one: its quote, found in the document, names it too');
select isnt(public.grant_profile_item_add(pg_temp.profile('pr-loop', 2), jsonb_build_object('part', 'eligibility',
    'text', 'Firms such as K-FB in rural counties may apply.', 'section_id', pg_temp.section('PR loop awards'),
    'quote', 'Firms of any size in rural counties may apply.')), null::bigint,
  'another agency''s customer is not this agency''s to guard');
select throws_ok($$select public.grant_profile_item_add(pg_temp.profile('pr-pub', 2), jsonb_build_object('part', 'application_instruction',
    'text', 'Harbor Mills Cooperative names each partner organization in full.', 'section_id', pg_temp.section('PR agency A note'),
    'quote', 'Harbor Mills Cooperative names each partner organization in full'))$$,
  'GR053', null, 'a quote the database cannot check (no stored text) is never taken as the record');
reset role;
select is((select count(*)::int from grant_profile_items where profile_id = pg_temp.profile('pr-loop', 2) and section_id = pg_temp.section('PR loop awards')), 2,
  'only the public record and the other agency''s name were written');

-- ---------------------------------------------------------------- supersede, and the audit trail

select pg_temp.as_service();
set local role service_role;
select public.grant_profile_supersede(pg_temp.profile('pr-pub', 2));
select is(public.grant_profile_current(pg_temp.grant_id('pr-pub')), null::bigint, 'a superseded version leaves the grant with no current research');
reset role;
select is((select array_agg(distinct action order by action) from audit_log where agency_id = pg_temp.agency('agency-a') and action like 'grant_profile_%'),
  array['grant_profile_item.add', 'grant_profile_item.remove', 'grant_profile_review.approve', 'grant_profile_review.save'],
  'each member writer is audited on the agency');

select * from finish();
rollback;
