begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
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

-- Phase 3 final fix wave, FR-1 fix round 1 (fr1-re-review.md; rulings FR-d, FR-h, FR-m, FR-n; task-fr1-fix1-brief.md;
-- 20261124000206_grants_final_fixes_2.sql):
--  * the rebuild loop: grant_brief_reuse answers with a ready brief only, never an approved one (an approved brief found at call 0 is not in
--    force, so the rebuild would give it back);
--  * FR-d, FR-m: a rule, a research statement or section, or a quoted source the build read that lost its approval or its quote during the
--    build is a stale reason at the save, not a refusal; one the build never read is still refused;
--  * FR-h: an AI-use rule change stales only a brief whose rule in force now is not the one it read (the save stores it);
--  * the notice length: a 100-character title is cut to 60, at most two changes are named, and each notice keeps its next step within 300;
--  * FR-n: a build_brief job that dies with its brief still building fails the brief, and its requester, owners and admins are told.
-- Fixtures (superuser; rolled back): agency A (AA admin, AO owner, AS staff assigned to client FA and to workspace W1; W2 has nobody), the
-- grant g-two with its approved research (one section, two statements) and agency A's approved rule, the grant g-rule for the AI rules, and
-- the grant g-long whose title is 100 characters.

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('22222222-2222-2222-2222-222222222222', 'admin'), ('33333333-3333-3333-3333-333333333333', 'owner'),
                     ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients;
insert into companies (client_id, name) select c.id, v.k from clients c cross join (values ('K1'), ('K2')) v (k);
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, '55555555-5555-5555-5555-555555555555' from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'K1';
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  select 'grants_gov', v.s, 'live', 'https://api.grants.gov', v.t, 'https://grants.gov/search-results-detail/' || v.s, 'posted', 'h-' || v.s
  from (values ('g-two', 'Grant g-two'), ('g-rule', 'Grant g-rule'),
               ('g-long', 'A long grant title ' || repeat('x', 66) || ' that ends here')) v (s, t);
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'strategy_in_progress', 'needs_verification'
  from grant_workspaces w join companies k on k.id = w.company_id cross join grant_opportunities o
  where (k.name = 'K1' and o.source_id in ('g-two', 'g-rule', 'g-long')) or (k.name = 'K2' and o.source_id = 'g-rule');

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.agency() returns bigint language sql security definer as $$ select id from public.agencies $$;
create function pg_temp.client() returns bigint language sql security definer as $$ select id from public.clients $$;
create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$
  select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.app(p_company text, p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a join public.grant_workspaces w on w.id = a.workspace_id join public.companies k on k.id = w.company_id
  where k.name = p_company and a.opportunity_id = pg_temp.grant_id(p_grant) $$;
-- a brief as the worker leaves it: building, or built an hour ago (ready or approved), with an inputs hash of its version's digit
create function pg_temp.brief(p_company text, p_grant text, p_version int, p_status text) returns bigint
language sql security definer as $$
  with b as (
    insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap,
                                              requested_by, approved_by, approved_at, recommendation)
    select a.client_id, a.workspace_id, a.id, a.opportunity_id, p_version, p_status, left(repeat(p_version::text, 64), 64),
           case when p_status <> 'building' then now() - interval '1 hour' end, 'investigate', '55555555-5555-5555-5555-555555555555',
           case when p_status = 'approved' then '22222222-2222-2222-2222-222222222222'::uuid end, case when p_status = 'approved' then now() end,
           case when p_status = 'approved' then 'investigate' end
    from public.grant_applications a where a.id = pg_temp.app(p_company, p_grant)
    returning id, status),
  -- FR-2 L-6: a building brief's copy of its inputs lives beside it
  i as (insert into public.grant_brief_build_inputs (brief_id, inputs) select b.id, '{"applicationId": 1}' from b where b.status = 'building')
  select id from b $$;
create function pg_temp.b(p_company text, p_grant text, p_version int) returns bigint language sql security definer as $$
  select id from public.grant_strategy_briefs where application_id = pg_temp.app(p_company, p_grant) and version = p_version $$;
create function pg_temp.status(p_id bigint) returns text language sql security definer as $$
  select status || coalesce(': ' || stale_reason, '') from public.grant_strategy_briefs where id = p_id $$;
create function pg_temp.scope(p_app bigint) returns jsonb language sql security definer as $$
  select jsonb_build_object('id', s.rule_id, 'rule', s.rule) from public.grant_ai_drafting_scope(p_app) s $$;

-- g-two's research: its NOFO, read, one section; a ready version agency A approved, with two official statements on it; A's approved rule
create temp table s as select 'Only small businesses located in the United States may apply. Applications are scored on the project narrative and the budget.'::text as body;
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', pg_temp.grant_id(v.g), 'nofo', v.t, 'https://grants.gov/' || v.g || '/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://grants.gov'
  from (values ('g-two', 'Two NOFO'), ('g-rule', 'Rule NOFO')) v (g, t);
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, md5(title) || md5(title), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items where title in ('Two NOFO', 'Rule NOFO');
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Program rules', 0, char_length(s.body), md5(s.body) || md5(i.title), s.body
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id cross join s where i.title in ('Two NOFO', 'Rule NOFO');
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id;
create function pg_temp.section(p_title text) returns bigint language sql security definer as $$
  select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = p_title $$;
select set_config('app.grants_seed', 'on', true);
insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  select pg_temp.grant_id('g-two'), 1, 'ready', repeat('a', 64), array(select v.id from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id
                                                                            where i.title = 'Two NOFO'), 'live';
select set_config('app.grants_seed', '', true);
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, page)
  select f.id, 0, 'extract', 'eligibility', 'official_requirement', 'Only small businesses in the United States may apply.', pg_temp.section('Two NOFO'),
         'Only small businesses located in the United States may apply.', 0, 61, 1
  from grant_funder_profiles f where f.opportunity_id = pg_temp.grant_id('g-two');
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, removed_item_ids, licence_checked, reviewed_at, approved_at)
  select pg_temp.agency(), f.id, f.inputs_hash, '{}', true, now(), now() from grant_funder_profiles f where f.opportunity_id = pg_temp.grant_id('g-two');
insert into grant_requirements (opportunity_id, owner_agency_id, kind, requirement_text, citation_url, citation_section, origin, review_state, approved_hash)
  values (pg_temp.grant_id('g-two'), pg_temp.agency(), 'applicant_type', 'Small businesses may apply', 'https://grants.gov/g-two', 'Section 3', 'staff', 'approved', 'h-g-two');
create function pg_temp.item() returns bigint language sql security definer as $$ select id from public.grant_profile_items where position = 0 $$;
create function pg_temp.req() returns bigint language sql security definer as $$ select id from public.grant_requirements where requirement_text = 'Small businesses may apply' $$;
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
  select w.client_id, w.id, 'state', 'Located in Texas.', '"TX"', 'staff_entry', 'confirmed', '55555555-5555-5555-5555-555555555555', now(), 'Seen on the filing'
  from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'K1';
create function pg_temp.fact() returns bigint language sql security definer as $$ select id from public.grant_facts where claim = 'Located in Texas.' $$;

-- a save of p_claims (code's, one section each) and a note for every other section, with the facts and refs the build read and p_more
create function pg_temp.save_p(p_claims jsonb, p_read jsonb default '{}', p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('claims', p_claims,
    'section_notes', (select jsonb_object_agg(x, 'no_supported_claims') from unnest(array['eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths',
        'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation']) x
                      where x not in (select e ->> 'section' from jsonb_array_elements(p_claims) e)),
    'facts_used', jsonb_build_array(jsonb_build_object('id', pg_temp.fact(), 'state', 'confirmed', 'confirmed_at', null, 'evidence_gone', false)),
    'refs_read', p_read, 'dropped', 0, 'recommendation_proposed', null, 'recommendation_cap', 'investigate', 'prompt_version', 'brief-2', 'schema_version', 's1') || p_more $$;
create function pg_temp.claim(p_key text, p_section text, p_type text, p_text text, p_refs jsonb, p_other text default null) returns jsonb language sql as $$
  select jsonb_build_object('key', p_key, 'section', p_section, 'claim_type', p_type, 'origin', 'code', 'text', p_text, 'refs', p_refs, 'needed_other', p_other) $$;
create function pg_temp.fact_claim() returns jsonb language sql as $$
  select pg_temp.claim('e1', 'eligibility', 'verified_fact', 'The customer is based in Texas.', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact()))) $$;
create function pg_temp.told(p_key text) returns text[] language sql security definer as $$
  select coalesce(array_agg(left(n.user_id::text, 1) || ': ' || n.text order by n.user_id, n.id), '{}') from public.notifications n where n.engine_key like p_key $$;

-- ---------------------------------------------------------------- the rebuild loop: reuse takes a ready brief only

select pg_temp.brief('K1', 'g-two', 1, 'approved');
select pg_temp.brief('K1', 'g-two', 2, 'building');
update grant_strategy_briefs set inputs_hash = null where id = pg_temp.b('K1', 'g-two', 2);
select is(grant_brief_reuse(pg_temp.b('K1', 'g-two', 2), repeat('1', 64), '{"applicationId": 1}'), null::bigint,
  'an approved brief built from the same inputs is never the answer: at call 0 it is not in force, so a rebuild after Investigate or a send-back builds');
select is((select status || ' ' || inputs_hash from grant_strategy_briefs where id = pg_temp.b('K1', 'g-two', 2)), 'building ' || repeat('1', 64),
  'the building brief takes the hash and is built');
select pg_temp.brief('K1', 'g-two', 3, 'ready');
select pg_temp.brief('K1', 'g-two', 4, 'building');
update grant_strategy_briefs set inputs_hash = null where id = pg_temp.b('K1', 'g-two', 4);
select is(grant_brief_reuse(pg_temp.b('K1', 'g-two', 4), repeat('3', 64), '{}'), pg_temp.b('K1', 'g-two', 3), 'a ready brief built from the same inputs is the answer, as before');
delete from grant_strategy_briefs where application_id = pg_temp.app('K1', 'g-two');

-- ---------------------------------------------------------------- FR-d, FR-m: approvals and quotes lost during the build

-- a rule the build read, no longer approved
select pg_temp.brief('K1', 'g-two', 5, 'building');
select pg_temp.brief('K1', 'g-two', 6, 'building');
update grant_requirements set review_state = 'pending' where id = pg_temp.req();
create function pg_temp.rule_claims() returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.fact_claim(), pg_temp.claim('c1', 'criteria', 'official_requirement', 'Small businesses may apply.',
                                                              jsonb_build_array(jsonb_build_object('kind', 'requirement', 'id', pg_temp.req())))) $$;
select throws_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.b('K1', 'g-two', 6), pg_temp.save_p(pg_temp.rule_claims())), '23514', null,
  'a rule the build did not read as approved is still refused at the save');
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.b('K1', 'g-two', 5),
                       pg_temp.save_p(pg_temp.rule_claims(), jsonb_build_object('requirement', jsonb_build_array(pg_temp.req())))),
  'FR-d: one it read, whose approval was withdrawn during the build, keeps the paid work');
select is(pg_temp.status(pg_temp.b('K1', 'g-two', 5)), 'stale: The approval of a rule it cites changed while it was built.', 'the brief is kept, stale, with why');
update grant_requirements set review_state = 'approved' where id = pg_temp.req();

-- a research statement and a section the build read, whose approval was withdrawn
select pg_temp.brief('K1', 'g-two', 7, 'building');
update grant_profile_reviews set approved_at = null where owner_agency_id = pg_temp.agency();
create function pg_temp.research_claims() returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.fact_claim(),
    pg_temp.claim('c1', 'criteria', 'official_requirement', 'Only small businesses in the United States may apply.',
                  jsonb_build_array(jsonb_build_object('kind', 'profile_item', 'id', pg_temp.item()))),
    pg_temp.claim('m1', 'missing_evidence', 'missing_evidence', 'A fresh read of the program rules is needed.',
                  jsonb_build_array(jsonb_build_object('kind', 'section', 'id', pg_temp.section('Two NOFO'))), 'A fresh read of the program rules')) $$;
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.b('K1', 'g-two', 7),
                       pg_temp.save_p(pg_temp.research_claims(), jsonb_build_object('profile_item', jsonb_build_array(pg_temp.item()),
                                                                                    'section', jsonb_build_array(pg_temp.section('Two NOFO'))))),
  'FR-d: a statement and a section of research no longer approved keep the paid work');
select is(pg_temp.status(pg_temp.b('K1', 'g-two', 7)), 'stale: The funder research changed while it was built.', 'and the brief says the funder research changed');
update grant_profile_reviews set approved_at = now() where owner_agency_id = pg_temp.agency();

-- a quoted source the build read, whose licence ended (revoked) during the build
select pg_temp.brief('K1', 'g-two', 8, 'building');
update grant_knowledge_items set revoked_at = now() where title = 'Two NOFO';
create function pg_temp.quote_claims() returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.fact_claim(),
    pg_temp.claim('c1', 'criteria', 'official_requirement', 'The narrative and the budget are scored.',
                  jsonb_build_array(jsonb_build_object('kind', 'section', 'id', pg_temp.section('Two NOFO'),
                                                       'quote', 'Applications are scored on the project narrative and the budget.')))) $$;
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.b('K1', 'g-two', 8),
                       pg_temp.save_p(pg_temp.quote_claims(), jsonb_build_object('section', jsonb_build_array(pg_temp.section('Two NOFO'))))),
  'FR-m: a quote whose source may no longer be quoted keeps the paid work');
select is(pg_temp.status(pg_temp.b('K1', 'g-two', 8)), 'stale: A source it quotes changed while it was built.', 'and the brief says a source it quotes changed');
create function pg_temp.quote_valid(p_origin text) returns text language sql as $$
  select private.grant_claim_valid(
    jsonb_build_object('brief_id', pg_temp.b('K1', 'g-two', 8), 'claim_type', 'official_requirement', 'origin', p_origin, 'text', 'The narrative and the budget are scored.',
                       'refs_read', jsonb_build_object('section', jsonb_build_array(pg_temp.section('Two NOFO')))),
    jsonb_build_array(jsonb_build_object('kind', 'section', 'section_id', pg_temp.section('Two NOFO'),
                                         'quote', 'Applications are scored on the project narrative and the budget.')), pg_temp.agency()) $$;
select is(pg_temp.quote_valid('model'), null, 'a model claim on that read quote is the save''s to judge');
-- revoking the item also drops its stored text (the text guard), so the quote is no longer found either: the same class
select ok(pg_temp.quote_valid('staff') in ('section_quote_licence', 'section_quote_not_found'), 'a person''s claim on it is still refused');
update grant_knowledge_items set revoked_at = null where title = 'Two NOFO';

-- ---------------------------------------------------------------- the notice length

-- the research failures name the grant cut to 60 characters, and the error code to 40
insert into grant_jobs (kind, payload, client_id, status, attempts, last_error_code)
  select v.k, jsonb_build_object('opportunity_id', pg_temp.grant_id('g-long')), pg_temp.client(), 'failed', 6, 'an_error_code_that_runs_on_' || repeat('z', 60)
  from (values ('infer_profile'), ('extract_section'), ('fetch_official_document')) v (k);
select private.grant_job_failed(j) from grant_jobs j where j.status = 'failed' and j.client_id = pg_temp.client() order by j.id;
select ok((select count(*) = 6 and bool_and(char_length(n.text) <= 300 and n.text like '%A long grant title ' || repeat('x', 41) || '%'
                                            and n.text like '%error an_error_code_that_runs_on_zzzzzzzzzzzzz)%'
                                            and (n.text like '%start it again.' or n.text like '%add the items by hand.' or n.text like '%by hand from the official page.'))
           from notifications n where n.engine_key like 'grant_job_failed:%:' || pg_temp.grant_id('g-long') || ':%'),
  'each research failure names the grant in 60 characters and its error in 40, and keeps its next step within 300 characters');

-- ---------------------------------------------------------------- FR-n: a build_brief job that dies

delete from grant_jobs;
select pg_temp.brief('K1', 'g-two', 10, 'building');
insert into grant_jobs (kind, payload, client_id, status, attempts, last_error_code)
  values ('build_brief', jsonb_build_object('brief_id', pg_temp.b('K1', 'g-two', 10), 'call', 1), pg_temp.client(), 'failed', 6, 'db_error'),
         ('build_brief', jsonb_build_object('brief_id', pg_temp.b('K1', 'g-two', 10), 'call', 2), pg_temp.client(), 'failed', 6, 'db_error');
select private.grant_job_failed(j) from grant_jobs j where j.kind = 'build_brief' order by j.id;
select is((select b.status || ' ' || b.fail_code || ' ' || coalesce((select i.inputs::text from grant_brief_build_inputs i where i.brief_id = b.id), 'none')
           from grant_strategy_briefs b where b.id = pg_temp.b('K1', 'g-two', 10)),
  'failed job_failed none', 'FR-n: a build_brief job that dies with its brief still building fails the brief, and its inputs go');
select is(pg_temp.told('grant_brief_failed:' || pg_temp.b('K1', 'g-two', 10) || ':%'),
  array['2: The strategy brief for Grant g-two could not be built. Ask for it again.', '3: The strategy brief for Grant g-two could not be built. Ask for it again.',
        '5: The strategy brief for Grant g-two could not be built. Ask for it again.'],
  'its requester, the owners and the admins are told, as grant_brief_fail tells them');
select is((select array_agg(n.repeats) from notifications n where n.engine_key like 'grant_brief_failed:' || pg_temp.b('K1', 'g-two', 10) || ':%'), array[1, 1, 1],
  'once each: the second dead job finds the brief failed and adds nothing');

-- the save's stale notice
select pg_temp.brief('K1', 'g-long', 1, 'building');
select pg_temp.brief('K1', 'g-long', 2, 'building');
select grant_brief_save(pg_temp.b('K1', 'g-long', 1), pg_temp.save_p(jsonb_build_array(pg_temp.fact_claim()), '{}', '{"changed": ["check", "research", "grant", "documents"]}'));
select grant_brief_save(pg_temp.b('K1', 'g-long', 2), pg_temp.save_p(jsonb_build_array(pg_temp.fact_claim()), '{}', '{"changed": ["awards", "services", "ai_rule"]}'));
select is((select array_agg(stale_reason order by version) from grant_strategy_briefs where application_id = pg_temp.app('K1', 'g-long')),
  array['The eligibility check, the funder research and other inputs changed while it was built.',
        'The award records linked to this grant and other inputs changed while it was built.'],
  'at most two changes are named, then "and other inputs"; two long ones that would push the next step past 300 characters name one');
select is(pg_temp.told('grant_brief_stale_at_save:' || pg_temp.b('K1', 'g-long', 1) || ':%'),
  array['5: The strategy brief for A long grant title ' || repeat('x', 41) || ' was built, but it is already out of date: the eligibility check, the funder research and other inputs changed while it was built. Build it again on the Strategy page before it is approved.'],
  'the stale notice cuts a 100-character title to 60 and keeps its next step');
select ok((select bool_and(char_length(n.text) <= 300 and n.text like '%Build it again on the Strategy page before it is approved.') from notifications n
           where n.engine_key like 'grant_brief_stale_at_save:%'), 'every stale notice keeps its next step within 300 characters');

-- ---------------------------------------------------------------- the save keeps the rule the build read

select pg_temp.brief('K1', 'g-two', 9, 'building');
select grant_brief_save(pg_temp.b('K1', 'g-two', 9), pg_temp.save_p(jsonb_build_array(pg_temp.fact_claim()), '{}',
                                                                    jsonb_build_object('ai_rule', pg_temp.scope(pg_temp.app('K1', 'g-two')))));
select is((select status || ' ' || ai_rule::text from grant_strategy_briefs where id = pg_temp.b('K1', 'g-two', 9)), 'ready {"id": null, "rule": "not_stated"}',
  'FR-h: a saved brief keeps the AI-use rule its build read');

-- ---------------------------------------------------------------- FR-h: a rule change stales only a brief whose rule in force changed

create function pg_temp.rule_ai(p_rule text) returns bigint language sql security definer as $$
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, recorded_by)
  select pg_temp.grant_id('g-rule'), pg_temp.agency(), p_rule, i.id, pg_temp.section('Rule NOFO'), 'Only small businesses located in the United States may apply.',
         i.source_url, '22222222-2222-2222-2222-222222222222'
  from public.grant_knowledge_items i where i.title = 'Rule NOFO'
  returning id $$;
create temp table r as select pg_temp.rule_ai('allowed') as first;
update grant_ai_use_rules set approved_by = '22222222-2222-2222-2222-222222222222', approved_at = now() where id = (select first from r);
select pg_temp.brief('K1', 'g-rule', 1, 'ready');
update grant_strategy_briefs set ai_rule = pg_temp.scope(pg_temp.app('K1', 'g-rule')) where id = pg_temp.b('K1', 'g-rule', 1);
select pg_temp.brief('K2', 'g-rule', 1, 'ready'); -- saved before 5210: the rule it read is not known
select is(pg_temp.scope(pg_temp.app('K1', 'g-rule')) ->> 'rule', 'allowed', 'the rule in force is the approved allowed rule');
alter table r add column second bigint, add column strict bigint;
update r set second = pg_temp.rule_ai('allowed');
update grant_ai_use_rules set approved_by = '22222222-2222-2222-2222-222222222222', approved_at = now() where id = (select second from r);
select is(array[pg_temp.status(pg_temp.b('K1', 'g-rule', 1)), pg_temp.status(pg_temp.b('K2', 'g-rule', 1))],
  array['ready', 'stale: The funder''s rule on AI-written text changed.'],
  'FR-h: a second allowed rule leaves the rule in force as it was: that brief stays ready; one whose read rule is not known is staled, as before');
update r set strict = pg_temp.rule_ai('prohibited');
update grant_ai_use_rules set approved_by = '22222222-2222-2222-2222-222222222222', approved_at = now() where id = (select strict from r);
select is(pg_temp.status(pg_temp.b('K1', 'g-rule', 1)), 'stale: The funder''s rule on AI-written text changed.',
  'a prohibiting rule changes the rule in force, so the brief goes stale');
select is(pg_temp.told('grant_brief_stale:ai_rule:' || (select second from r) || ':%'),
  array['2: The strategy brief for Grant g-rule is out of date. The funder''s rule on AI-written text changed.',
        '3: The strategy brief for Grant g-rule is out of date. The funder''s rule on AI-written text changed.',
        '5: The strategy brief for Grant g-rule is out of date. The funder''s rule on AI-written text changed.'],
  'the change that left the rule in force was told of one brief only (W2''s, whose rule is not known), never of two');

select * from finish();
rollback;
