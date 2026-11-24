begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_briefs.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(50);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 32 (spec §4.7, §4.4.1, §7.3, §15.4; Review Focus 5; I8, D2; task-32-carries.md): briefs go stale when their inputs change, the
-- assessment shown is recomputed, and an AI rule that opens drafting stops counting once its source changed.
-- Fixtures (superuser; rolled back): agency A has AA (admin), AS and A3 (staff, both on workspace W1 of the funding client FA) and A2 (staff,
-- on FA's second workspace W2); agency B has BA (admin) and BS (staff, on workspace WB of client FB). Grants, all public: g-one (researched,
-- version 1 approved by A and B), g-two, and g-ai, g-rev, g-strict (each with one AI-use rule of agency A). W1 pursues g-one and g-two, W2
-- g-one and the three AI grants, WB g-one. Briefs: B1 (W1, g-one, ready), B2 (W1, g-two, ready), BB (WB, g-one, approved).

-- ---------------------------------------------------------------- fixtures

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('99999999-9999-9999-9999-999999999999'), ('88888888-8888-8888-8888-888888888888'), ('44444444-4444-4444-4444-444444444444'),
  ('33333333-3333-3333-3333-333333333333');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-a', '99999999-9999-9999-9999-999999999999', 'staff'),
               ('agency-a', '88888888-8888-8888-8888-888888888888', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin'),
               ('agency-b', '33333333-3333-3333-3333-333333333333', 'staff')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('FA', '55555555-5555-5555-5555-555555555555'), ('FA', '99999999-9999-9999-9999-999999999999'),
               ('FA', '88888888-8888-8888-8888-888888888888'), ('FB', '33333333-3333-3333-3333-333333333333')) v (n, u) on v.n = c.name;
insert into companies (client_id, name)
  select id, v.k from clients c join (values ('FA', 'K1'), ('FA', 'K2'), ('FB', 'KB')) v (n, k) on v.n = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name in ('K1', 'K2', 'KB');
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('K1', '55555555-5555-5555-5555-555555555555'), ('K1', '99999999-9999-9999-9999-999999999999'),
               ('K2', '88888888-8888-8888-8888-888888888888'), ('KB', '33333333-3333-3333-3333-333333333333')) v (k, u) on v.k = k.name;

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  select 'grants_gov', v.s, 'live', 'https://api.grants.gov', v.t, 'https://grants.gov/search-results-detail/' || v.s, 'posted', 'h-' || v.s
  from (values ('g-one', 'Grant one'), ('g-two', 'Grant two'), ('g-ai', 'AI grant'), ('g-rev', 'Revoked grant'), ('g-strict', 'Strict grant')) v (s, t);
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, v.stage, 'needs_verification'
  from (values ('K1', 'g-one', 'strategy_in_progress'), ('K1', 'g-two', 'strategy_in_progress'), ('K2', 'g-one', 'eligibility_review'),
               ('KB', 'g-one', 'strategy_in_progress'), ('K2', 'g-ai', 'eligibility_review'), ('K2', 'g-rev', 'eligibility_review'),
               ('K2', 'g-strict', 'eligibility_review')) v (k, g, stage)
  join companies k on k.name = v.k join grant_workspaces w on w.company_id = k.id join grant_opportunities o on o.source_id = v.g;

-- each grant's own NOFO, one version read and stored
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin,
                                   retrieved_from)
  select 'program', o.id, 'nofo', v.title, 'https://grants.gov/' || v.g || '/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live',
         'https://grants.gov'
  from (values ('g-one', 'One NOFO'), ('g-ai', 'AI NOFO'), ('g-rev', 'Rev NOFO'), ('g-strict', 'Strict NOFO')) v (g, title)
  join grant_opportunities o on o.source_id = v.g;
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(title, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items;
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Program rules', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id
  join (values ('One NOFO', 'Only small businesses located in the United States may apply. Projects must serve rural communities in the region.'),
               ('AI NOFO', 'Applicants may use AI tools to help draft the narrative sections of the application. Budgets are reviewed separately.'),
               ('Rev NOFO', 'Applicants may use AI tools to help draft the narrative sections of the application. Budgets are reviewed separately.'),
               ('Strict NOFO', 'Applications written with AI tools will not be accepted by this program. Budgets are reviewed separately.')) t (title, body)
    on t.title = i.title;
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id;

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.as_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role": "service_role"}', true) $$;
create function pg_temp.h(p text) returns text language sql as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
-- security definer: these look up rows the caller may not read
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
create function pg_temp.ws(p_company text) returns bigint language sql security definer as $$
  select w.id from public.grant_workspaces w join public.companies k on k.id = w.company_id where k.name = p_company $$;
create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$
  select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.app(p_company text, p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a where a.workspace_id = pg_temp.ws(p_company) and a.opportunity_id = pg_temp.grant_id(p_grant) $$;
create function pg_temp.item(p_title text) returns bigint language sql security definer as $$ select id from public.grant_knowledge_items where title = p_title $$;
create function pg_temp.fact(p_claim text) returns bigint language sql security definer as $$ select id from public.grant_facts where claim = p_claim $$;
create function pg_temp.brief(p_company text, p_grant text) returns bigint language sql security definer as $$
  select min(id) from public.grant_strategy_briefs where application_id = pg_temp.app(p_company, p_grant) $$;
-- a brief's status, and why it went stale
create function pg_temp.st(p_company text, p_grant text) returns text language sql security definer as $$
  select status || coalesce(': ' || stale_reason, '') from public.grant_strategy_briefs where id = pg_temp.brief(p_company, p_grant) $$;
-- the queued re-checks, as "<company> <grant> <how many>"
create function pg_temp.rechecks() returns text language sql security definer as $$
  select coalesce(string_agg(k.name || ' ' || o.source_id || ' ' || x.n, ', ' order by k.name, o.source_id), '')
  from (select (j.payload ->> 'application_id')::bigint as app, count(*) as n from public.grant_jobs j where j.kind = 'recheck' group by 1) x
  join public.grant_applications a on a.id = x.app join public.grant_workspaces w on w.id = a.workspace_id
  join public.companies k on k.id = w.company_id join public.grant_opportunities o on o.id = a.opportunity_id $$;
-- the notices whose key starts so, as "<person> <client> <repeats>"
create function pg_temp.notes(p_key text) returns text language sql security definer as $$
  select coalesce(string_agg(u.name || ' ' || c.name || ' ' || n.repeats, ', ' order by u.name, c.name), '')
  from public.notifications n join public.clients c on c.id = n.client_id
  join (values ('22222222-2222-2222-2222-222222222222', 'AA'), ('55555555-5555-5555-5555-555555555555', 'AS'),
               ('99999999-9999-9999-9999-999999999999', 'A3'), ('88888888-8888-8888-8888-888888888888', 'A2'),
               ('44444444-4444-4444-4444-444444444444', 'BA'), ('33333333-3333-3333-3333-333333333333', 'BS')) u (id, name) on u.id::uuid = n.user_id
  where n.engine_key like p_key || '%' $$;
-- every brief back to where it started, and no notices or jobs, before the next change
create function pg_temp.reset() returns void language sql security definer as $$
  update public.grant_strategy_briefs set status = case when workspace_id = pg_temp.ws('KB') then 'approved' else 'ready' end, stale_reason = null
  where status in ('ready', 'approved', 'stale');
  delete from public.notifications;
  delete from public.grant_jobs;
$$;
-- W1's applications each shown an assessment of a new latest check
create function pg_temp.assess() returns void language plpgsql security definer as $$
declare
  a record;
  v_check bigint;
  v_id bigint;
begin
  for a in select * from public.grant_applications where workspace_id = pg_temp.ws('K1') loop
    insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash,
                                                 engine_version, trigger, checked_at)
    values (a.client_id, a.workspace_id, a.id, a.opportunity_id, 'needs_verification', 'open', 'h', 'grants-eligibility-1', 'manual', now())
    returning id into v_check;
    update public.grant_applications set latest_check_id = v_check where id = a.id;
    insert into public.grant_assessments (client_id, workspace_id, application_id, eligibility_check_id, match_points, match_possible, package_in_hand,
                                          package_total, research_confidence, components, inputs_hash, engine_version, computed_at)
    values (a.client_id, a.workspace_id, a.id, v_check, 10, 20, 1, 2, 'low', '{}', repeat('a', 64), 'grants-assess-1', now())
    returning id into v_id;
    update public.grant_applications set latest_assessment_id = v_id where id = a.id;
  end loop;
end $$;
-- g-one's research, as the worker saves it: official statements quoted from its NOFO
create function pg_temp.req(p_pos int, p_part text, p_text text, p_quote text) returns jsonb language sql security definer as $$
  select jsonb_build_object('position', p_pos, 'origin', 'extract', 'part', p_part, 'claim_type', 'official_requirement', 'text', p_text,
    'section_id', s.id, 'quote', p_quote, 'char_start', strpos(s.text, p_quote) - 1, 'char_end', strpos(s.text, p_quote) - 1 + char_length(p_quote),
    'page', 1, 'occurrences', 1, 'support', 'code')
  from public.grant_knowledge_sections s where s.item_id = pg_temp.item('One NOFO') $$;
create function pg_temp.research(p_items jsonb) returns jsonb language sql security definer as $$
  select jsonb_build_object('opportunity_id', pg_temp.grant_id('g-one'), 'data_origin', 'live', 'items', p_items,
    'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where id = pg_temp.item('One NOFO'))),
    'source_text_hashes', jsonb_build_array(repeat('1', 64)), 'sections_read', 1, 'sections_total', 1,
    'client_id', (select id from public.clients where name = 'FA')) $$;
create function pg_temp.items_one() returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.req(0, 'mission', 'Small businesses in the United States may apply.',
                                       'Only small businesses located in the United States may apply.')) $$;
-- a fetch of an AI grant's NOFO with this text
create function pg_temp.fetched(p_title text, p_body text) returns jsonb language sql security definer as $$
  select jsonb_build_object('item_id', pg_temp.item(p_title), 'url_fetched', 'https://grants.gov/nofo', 'http_status', 200, 'mime', 'text/html',
    'bytes', char_length(p_body), 'raw_sha256', pg_temp.h(p_body || 'raw'), 'text_hash', pg_temp.h(p_body), 'text_status', 'read', 'pages', 1,
    'page_starts', jsonb_build_array(0), 'retrieved_from', 'https://grants.gov', 'data_origin', 'live',
    'sections', jsonb_build_array(jsonb_build_object('section_no', 1, 'heading', 'Program rules', 'section_kind', 'other', 'page_from', 1, 'page_to', 1,
                                                     'char_start', 0, 'char_end', char_length(p_body), 'section_hash', pg_temp.h(p_body || '1'),
                                                     'text', p_body))) $$;
create function pg_temp.scope(p_grant text) returns text language sql as $$
  select s.scope || ' ' || s.rule from public.grant_ai_drafting_scope(pg_temp.app('K2', p_grant)) s $$;

-- g-one's research, version 1, approved by both agencies
set local role service_role;
select pg_temp.as_service();
select grant_profile_save(pg_temp.research(pg_temp.items_one()));
reset role;
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
  select a.id, f.id, f.inputs_hash, true, now(), now() from agencies a, grant_funder_profiles f;

-- W1's facts: its state (used by B1 and B2), its revenue (B2's, past its last day but not yet expired) and its staff count, read from a
-- document (B1's); WB's state (BB's)
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select w.client_id, w.company_id, 'grant_evidence', 'staleness-1.pdf', 'application/pdf', 10, 'stored', 'staff', w.client_id || '/' || gen_random_uuid()
  from grant_workspaces w where w.id = pg_temp.ws('K1');
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select d.client_id, d.company_id, pg_temp.ws('K1'), d.id, 'other' from vault_documents d where d.file_name = 'staleness-1.pdf';
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by, confirmed_at,
                         confirm_note, valid_until)
  select w.client_id, w.id, v.k, v.claim, v.val::jsonb, v.src, case when v.src = 'document' then (select id from vault_documents where file_name = 'staleness-1.pdf') end,
         case when v.src = 'document' then 'page 1' end, case when v.src = 'document' then 'We employ 12 people.' end, 'confirmed',
         '55555555-5555-5555-5555-555555555555', now(), 'Seen on the filing', v.until
  from (values ('K1', 'state', 'Based in Texas', '"TX"', 'staff_entry', null::date),
               ('K1', 'annual_revenue', 'Revenue in 2020', '{"fiscal_year": 2020, "amount": 100000}', 'staff_entry', current_date - 1),
               ('K1', 'employees', 'Twelve staff', '12', 'document', null),
               ('KB', 'state', 'Based in Ohio', '"OH"', 'staff_entry', null)) v (ws, k, claim, val, src, until)
  join grant_workspaces w on w.id = pg_temp.ws(v.ws);

-- the briefs, as the worker saves them (B1 and BB are missing the founding date)
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, opportunity_hash,
                                   profile_id, facts_used, missing_keys, requested_by)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, v.status, repeat(v.h, 64), now(), 'h-' || v.g,
         (select f.id from grant_funder_profiles f where f.opportunity_id = a.opportunity_id),
         (select jsonb_agg(jsonb_build_object('id', pg_temp.fact(c), 'state', 'confirmed')) from unnest(v.facts) c), v.missing,
         '55555555-5555-5555-5555-555555555555'
  from (values ('K1', 'g-one', 'ready', '1', array['Based in Texas', 'Twelve staff'], array['founded_on']),
               ('K1', 'g-two', 'ready', '2', array['Based in Texas', 'Revenue in 2020'], '{}'::text[]),
               ('KB', 'g-one', 'approved', '3', array['Based in Ohio'], array['founded_on'])) v (k, g, status, h, facts, missing)
  join grant_applications a on a.id = pg_temp.app(v.k, v.g);
insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin)
  select client_id, workspace_id, id, 'eligibility', 0, 'verified_fact', 'The customer is based in Texas.', 'code'
  from grant_strategy_briefs where id = pg_temp.brief('K1', 'g-one');
insert into grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id)
  select client_id, workspace_id, brief_id, id, 'fact', pg_temp.fact('Based in Texas') from grant_brief_claims;

-- the AI rules agency A recorded and approved: drafting is allowed on g-ai and g-rev, and prohibited on g-strict
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, recorded_by, approved_by, approved_at)
  select o.id, pg_temp.agency('agency-a'), v.rule, i.id, s.id, v.quote, i.source_url, '22222222-2222-2222-2222-222222222222',
         '22222222-2222-2222-2222-222222222222', now()
  from (values ('g-ai', 'AI NOFO', 'allowed', 'Applicants may use AI tools to help draft the narrative sections of the application.'),
               ('g-rev', 'Rev NOFO', 'allowed', 'Applicants may use AI tools to help draft the narrative sections of the application.'),
               ('g-strict', 'Strict NOFO', 'prohibited', 'Applications written with AI tools will not be accepted by this program.')) v (g, title, rule, quote)
  join grant_opportunities o on o.source_id = v.g join grant_knowledge_items i on i.title = v.title join grant_knowledge_sections s on s.item_id = i.id;

-- disposal needs a keep-until date that has passed: a 12-month rule on all of W1 from 2020
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select grant_retention_policy_save(pg_temp.agency('agency-a'), null, 'Funder terms', 'funder', null, null, 12, 'custom_date', 'all', null, true);
select grant_retention_assign(pg_temp.ws('K1'), (select id from grant_retention_policies where name = 'Funder terms'), null, '2020-01-01', true);
reset role;
select pg_temp.assess();
select pg_temp.reset();

-- ---------------------------------------------------------------- a new fact (I8)

set local role authenticated;
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select grant_fact_add(pg_temp.ws('K2'), 'founded_on', 'Founded in 2015', '"2015-03-01"', 'staff_entry', true, 'Seen on the filing');
reset role;
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('KB', 'g-one'), pg_temp.rechecks()],
  array['ready', 'approved', 'K2 g-ai 1, K2 g-one 1, K2 g-rev 1, K2 g-strict 1'],
  'a fact of another workspace, for a key both briefs miss, marks neither stale and re-checks only that workspace''s applications');
select ok((select bool_and(latest_assessment_id is not null) from grant_applications where workspace_id = pg_temp.ws('K1')),
  'and W1''s assessments stay shown');

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_fact_add(pg_temp.ws('K1'), 'founded_on', 'Founded in 2016', '"2016-03-01"', 'staff_entry', false, null);
reset role;
select is(pg_temp.st('K1', 'g-one'), 'ready', 'an unconfirmed answer for a key the brief misses is not yet an input: nothing goes stale');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_fact_confirm(pg_temp.fact('Founded in 2016'), 'Seen on the filing');
reset role;
select is(pg_temp.st('K1', 'g-one'), 'stale: A fact was confirmed for founded on.', 'once it is confirmed, the brief that missed it is stale, with why');
select pg_temp.reset();

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_fact_add(pg_temp.ws('K1'), 'founded_on', 'Founded in March 2016', '"2016-03-01"', 'staff_entry', true, 'Seen on the filing');
reset role;
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('K1', 'g-two')], array['stale: A fact was added for founded on.', 'ready'],
  'a new confirmed fact for a key in missing_keys marks that brief stale; a brief that neither missed nor used the key stays ready');
select pg_temp.reset();

-- ---------------------------------------------------------------- an edit (I8): one change, one notice per person

select pg_temp.assess();
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_fact_edit(pg_temp.fact('Based in Texas'), 'Based in Oklahoma', '"OK"', 'Seen on the new filing');
reset role;
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('K1', 'g-two'), pg_temp.st('KB', 'g-one')],
  array['stale: A fact was edited.', 'stale: A fact was edited.', 'approved'],
  'an edit (a superseding insert) marks every brief of the workspace that used the fact stale, and no other workspace''s');
select is(pg_temp.notes('grant_brief_stale:'), 'A3 FA 1', 'the change tells the workspace''s other assigned staff member once, not once per brief (the editor is not told)');
select is((select text || ' ' || link from notifications where engine_key like 'grant_brief_stale:%'),
  -- Task 42c (Gate 3C M-9): the notice links to the first application marked (min(application_id)); the fixture's applications are inserted
  -- through a join, so their ids need not follow the values order, and the expected link is the lower of the two, never g-one's by position
  '2 strategy briefs are out of date. A fact was edited. /clients/' || (select id from clients where name = 'FA') || '/grants/applications/'
    || least(pg_temp.app('K1', 'g-one'), pg_temp.app('K1', 'g-two')) || '/strategy',
  'the notice says how many and why, and links to a Strategy page');
select is(array[pg_temp.rechecks(), (select count(*) filter (where latest_assessment_id is not null)::text from grant_applications where workspace_id = pg_temp.ws('K1'))],
  array['K1 g-one 1, K1 g-two 1', '0'],
  'each open application of the workspace has one re-check queued (deduped with the Phase 2 trigger), and its assessment is cleared until then');
select pg_temp.reset();

-- ---------------------------------------------------------------- expiry

set local role service_role;
select pg_temp.as_service();
select grant_facts_expire();
reset role;
select is(array[pg_temp.st('K1', 'g-two'), pg_temp.st('K1', 'g-one')], array['stale: A fact expired.', 'ready'],
  'a fact expiring (state to expired) marks the brief that used it stale, and only that one');
select pg_temp.reset();

-- ---------------------------------------------------------------- disposal (D2)

select pg_temp.assess();
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select grant_dispose_confirm((select id from vault_documents where file_name = 'staleness-1.pdf'), 'Retention ended')$$,
  'the owner disposes of the document behind W1''s staff count');
reset role;
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('K1', 'g-two')], array['stale: The document behind a fact was disposed of.', 'ready'],
  'the brief citing that document''s fact is stale with a reason; the one that did not use it is not');
select is((select count(*)::int from grant_applications where workspace_id = pg_temp.ws('K1') and latest_assessment_id is not null), 0,
  'latest_assessment_id is cleared on the workspace''s open applications');
select is(pg_temp.rechecks(), 'K1 g-one 1, K1 g-two 1', 'and one recheck is queued for each, so the assessment is computed again');
select is((select array_agg(c.text || ' ' || (c.removed_at is null) || ' ' || r.fact_id)
           from grant_brief_claims c join grant_brief_claim_refs r on r.claim_id = c.id where c.brief_id = pg_temp.brief('K1', 'g-one')),
  array['The customer is based in Texas. true ' || pg_temp.fact('Based in Texas')], 'a stale brief keeps its claims and their references');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.brief('K1', 'g-two'),
                        jsonb_build_object('section', 'strengths', 'claim_type', 'verified_fact', 'text', 'The customer employs 12 people.',
                                           'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Twelve staff'))))),
  '23514', 'This statement''s sources do not fit its label (fact_not_usable).',
  'a verified_fact claim on the disposed fact is refused, even on a ready brief');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, pg_temp.brief('K1', 'g-one'),
                        jsonb_build_object('section', 'strengths', 'claim_type', 'verified_fact', 'text', 'The customer is based in Texas.',
                                           'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Based in Oklahoma'))))),
  '22023', null, 'and the stale brief takes no new claim at all');
reset role;
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, requested_by)
  select client_id, workspace_id, application_id, opportunity_id, 2, requested_by from grant_strategy_briefs where id = pg_temp.brief('K1', 'g-one');
set local role service_role;
select pg_temp.as_service();
select is(grant_brief_reuse((select max(id) from grant_strategy_briefs where application_id = pg_temp.app('K1', 'g-one')), repeat('1', 64)), null::bigint,
  'grant_brief_reuse does not return the stale brief, though its inputs hash is the same');
reset role;
delete from grant_strategy_briefs where status = 'building';
select pg_temp.reset();

-- ---------------------------------------------------------------- a changed eligibility decision

update grant_applications set eligibility_decision = 'ineligible' where id = pg_temp.app('KB', 'g-one');
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('KB', 'g-one')], array['ready', 'stale: The eligibility decision changed to Ineligible.'],
  'another customer''s decision marks only that application''s brief stale');
update grant_applications set eligibility_decision = 'needs_verification' where id = pg_temp.app('KB', 'g-one');
select pg_temp.reset();
update grant_applications set eligibility_decision = 'ineligible' where id = pg_temp.app('K1', 'g-one');
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('K1', 'g-two')], array['stale: The eligibility decision changed to Ineligible.', 'ready'],
  'a changed decision marks that application''s briefs only, not the workspace''s others');
update grant_applications set eligibility_decision = 'needs_verification' where id = pg_temp.app('K1', 'g-one');
select pg_temp.reset();

-- ---------------------------------------------------------------- a new content_hash on the grant (spec §7.3)

update grant_knowledge_items set next_check_at = now() + interval '7 days' where id = pg_temp.item('One NOFO');
update grant_opportunities set content_hash = 'h-g-one-amended' where id = pg_temp.grant_id('g-one');
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('KB', 'g-one'), pg_temp.st('K1', 'g-two')],
  array['stale: The grant''s official record changed.', 'stale: The grant''s official record changed.', 'ready'],
  'a new content_hash marks the briefs of both workspaces that pursue the grant stale, each with its own row');
select is(pg_temp.notes('grant_brief_stale:'), 'A3 FA 1, AS FA 1, BS FB 1', 'each workspace''s assigned staff are told once, under their own client');
select ok((select next_check_at <= now() from grant_knowledge_items where id = pg_temp.item('One NOFO')),
  'and the grant''s own documents are due to be fetched again at once');
select pg_temp.reset();

-- ---------------------------------------------------------------- the research: a voided review, an approval, a new version

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_profile_item_remove((select id from grant_profile_items where position = 0), 'Not what the funder says');
reset role;
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('KB', 'g-one')], array['stale: The funder research is no longer approved.', 'approved'],
  'a voided review marks the briefs of that agency stale; another agency''s approval stands');
select is(pg_temp.rechecks(), 'K1 g-one 1, K2 g-one 1', 'and re-checks that agency''s open applications on the grant, once each');
select pg_temp.reset();

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_profile_review_save((select id from grant_funder_profiles), '{"licence_checked": true}');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select grant_profile_review_approve((select id from grant_funder_profiles))$$, 'the admin approves the research again');
reset role;
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.rechecks()], array['ready', 'K1 g-one 1, K2 g-one 1'],
  'an approval marks nothing stale and re-checks the agency''s open applications on the grant, so their assessments are recomputed');
select pg_temp.reset();

set local role service_role;
select pg_temp.as_service();
select is(grant_profile_save(pg_temp.research(pg_temp.items_one())), (select id from grant_funder_profiles where version = 1),
  'a save with unchanged items writes no new version');
reset role;
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('KB', 'g-one'), pg_temp.rechecks(), pg_temp.notes('grant_brief_stale:')],
  array['ready', 'approved', '', ''], 'and marks nothing stale, queues nothing and tells no one');
set local role service_role;
select pg_temp.as_service();
select grant_profile_save(pg_temp.research(pg_temp.items_one()
  || jsonb_build_array(pg_temp.req(1, 'priority', 'Rural communities are served.', 'Projects must serve rural communities in the region.'))));
reset role;
select is(array[pg_temp.st('K1', 'g-one'), pg_temp.st('KB', 'g-one'), (select string_agg(version || ' ' || status, ', ' order by version) from grant_funder_profiles)],
  array['stale: The funder research changed.', 'stale: The funder research changed.', '1 superseded, 2 ready'],
  'a new profile version marks the briefs of both workspaces stale');
select is(pg_temp.rechecks(), 'K1 g-one 1, K2 g-one 1, KB g-one 1', 'and re-checks every open application on the grant once');
select pg_temp.reset();

-- ---------------------------------------------------------------- the AI rules: a permissive rule stops counting when its source changes

update grant_sources set approved_at = now(), approved_by = '22222222-2222-2222-2222-222222222222' where key = 'official_documents';
select is(array[pg_temp.scope('g-ai'), pg_temp.scope('g-rev'), pg_temp.scope('g-strict')],
  array['full_drafting allowed', 'full_drafting allowed', 'strategy_outline_review_only prohibited'], 'before any change: each grant''s rule as recorded');

set local role service_role;
select pg_temp.as_service();
select grant_knowledge_version_save(pg_temp.fetched('AI NOFO',
  'Applicants may use AI tools to help draft the narrative sections of the application. Budgets are reviewed by a panel.'));
reset role;
select is(array[pg_temp.scope('g-ai'), pg_temp.notes('grant_ai_rule_check:')], array['full_drafting allowed', ''],
  'a re-fetch whose new version keeps the quote changes nothing');

set local role service_role;
select pg_temp.as_service();
select grant_knowledge_version_save(pg_temp.fetched('AI NOFO', 'Applications must be written by the applicant. Budgets are reviewed by a panel.'));
reset role;
select is(pg_temp.scope('g-ai'), 'strategy_outline_review_only not_stated', 'a re-fetch whose new version drops the quote turns full_drafting into strategy only');
set local role authenticated;
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select is(pg_temp.scope('g-ai'), 'strategy_outline_review_only not_stated', 'the staff member on the workspace reads the same answer (security invoker)');
reset role;
select throws_ok(format($$select private.grant_ai_drafting_require(%s)$$, pg_temp.app('K2', 'g-ai')), 'GR046', null, 'and the drafting gate refuses');
select is((select quote || ' ' || (superseded_at is null) from grant_ai_use_rules where opportunity_id = pg_temp.grant_id('g-ai')),
  'Applicants may use AI tools to help draft the narrative sections of the application. true', 'the rule keeps its stored quote as a record (M-7)');
select is(array[pg_temp.notes('grant_ai_rule_check:'), (select text from notifications where engine_key like 'grant_ai_rule_check:%')],
  array['AA FA 1', 'An AI rule needs checking: its source document changed.'], 'the owners and admins of the rule''s agency are told once');
select pg_temp.reset();

update grant_knowledge_items set revoked_at = now() where id in (pg_temp.item('Rev NOFO'), pg_temp.item('Strict NOFO'));
select is(array[pg_temp.scope('g-rev'), pg_temp.notes('grant_ai_rule_check:' || pg_temp.item('Rev NOFO'))],
  array['strategy_outline_review_only not_stated', 'AA FA 1'], 'a revoked item turns full_drafting into strategy only, and its agency is told');
select is(array[pg_temp.scope('g-strict'), pg_temp.notes('grant_ai_rule_check:' || pg_temp.item('Strict NOFO'))],
  array['strategy_outline_review_only prohibited', ''], 'a strict rule on a revoked item keeps counting (it only limits), with no notice');
select throws_ok(format($$select private.grant_ai_drafting_require(%s)$$, pg_temp.app('K2', 'g-strict')), 'GR043', null,
  'and still refuses drafting');

-- ---------------------------------------------------------------- fix round 1 (ruling T32-a): a stale rule keeps its rank; an ended licence closes the gate

-- g-mix: its funder's disclosure rule (from the funder's guide) and agency A's allowed rule (from the grant's NOFO); g-term: an allowed rule
insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from)
  values ('fed:test-mix', 'A test funder', 'federal_agency', 'live', 'https://grants.gov');
insert into grant_funder_codes (source_key, code, funder_id) select 'grants_gov', 'TST-MIX', id from grant_funders where funder_key = 'fed:test-mix';
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, funder_code)
  select 'grants_gov', v.s, 'live', 'https://api.grants.gov', v.t, 'https://grants.gov/search-results-detail/' || v.s, 'posted', 'h-' || v.s, v.code
  from (values ('g-mix', 'Mixed grant', 'TST-MIX'), ('g-term', 'Term grant', null)) v (s, t, code);
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'eligibility_review', 'needs_verification' from grant_workspaces w, grant_opportunities o
  where w.id = pg_temp.ws('K2') and o.source_id in ('g-mix', 'g-term');
insert into grant_knowledge_items (scope, funder_id, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                   data_origin, retrieved_from)
  select v.scope, case when v.scope = 'funder' then (select id from grant_funders where funder_key = 'fed:test-mix') end,
         case when v.scope = 'program' then pg_temp.grant_id(v.g) end, v.doc, v.title, 'https://grants.gov/' || v.g || '/' || v.doc,
         'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://grants.gov'
  from (values ('funder', 'g-mix', 'policy_guide', 'Mix guide'), ('program', 'g-mix', 'nofo', 'Mix NOFO'), ('program', 'g-term', 'nofo', 'Term NOFO')) v (scope, g, doc, title);
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, pg_temp.h(title), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items where title in ('Mix guide', 'Mix NOFO', 'Term NOFO');
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Program rules', 0, char_length(t.body), pg_temp.h(t.body), t.body
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id
  cross join lateral (select 'Applicants may use AI tools to help draft the narrative sections of the application. State that AI tools helped draft the narrative. '
                             || i.title || '.' as body) t
  where i.title in ('Mix guide', 'Mix NOFO', 'Term NOFO');
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v
where v.item_id = i.id and i.title in ('Mix guide', 'Mix NOFO', 'Term NOFO');
create function pg_temp.rule_ai(p_title text, p_rule text, p_disclosure text default null, p_stale boolean default false) returns bigint
language sql security definer as $$
  insert into public.grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text,
                                         recorded_by, approved_by, approved_at, source_changed_at)
  select i.funder_id, i.opportunity_id, case when i.opportunity_id is not null then pg_temp.agency('agency-a') end, p_rule, i.id, s.id,
         'Applicants may use AI tools to help draft the narrative sections of the application.', i.source_url, p_disclosure,
         '22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', now(), case when p_stale then now() end
  from public.grant_knowledge_items i join public.grant_knowledge_sections s on s.item_id = i.id where i.title = p_title
  returning id $$;
select pg_temp.rule_ai('Mix guide', 'disclosure_required', 'State that AI tools helped draft the narrative.');
select pg_temp.rule_ai('Mix NOFO', 'allowed');
select pg_temp.rule_ai('Term NOFO', 'allowed');
select is(array[pg_temp.scope('g-mix'), pg_temp.scope('g-term')], array['full_drafting disclosure_required', 'full_drafting allowed'],
  'fix round 1: while both are fresh, the funder''s disclosure rule outranks the grant''s allowed one');

update grant_ai_use_rules set source_changed_at = now() where item_id = pg_temp.item('Mix guide');
select is(pg_temp.scope('g-mix'), 'strategy_outline_review_only not_stated',
  'I-1: a stale funder-level disclosure_required next to a fresh grant-level allowed gives strategy only, never full_drafting');
select throws_ok(format($$select private.grant_ai_drafting_require(%s)$$, pg_temp.app('K2', 'g-mix')), 'GR046', null,
  'and the drafting gate refuses, as "not stated"');
create temp table fresh_rule as select pg_temp.rule_ai('Mix guide', 'disclosure_required', 'Say that AI tools helped write the narrative.') as id;
select is((select s.scope || ' ' || s.rule || ' ' || (s.rule_id = (select id from fresh_rule)) || ' ' || r.disclosure_text
           from grant_ai_drafting_scope(pg_temp.app('K2', 'g-mix')) s join grant_ai_use_rules r on r.id = s.rule_id),
  'full_drafting disclosure_required true Say that AI tools helped write the narrative.',
  'I-1: a fresh disclosure_required wins its tie with the stale one, so drafting carries the fresh rule''s disclosure wording');
select pg_temp.rule_ai('Mix NOFO', 'prohibited', null, true);
select is(pg_temp.scope('g-mix'), 'strategy_outline_review_only prohibited', 'I-1: a stale strict rule still limits');
select throws_ok(format($$select private.grant_ai_drafting_require(%s)$$, pg_temp.app('K2', 'g-mix')), 'GR043', null, 'and refuses drafting with GR043');

update grant_knowledge_items set licence_expires_on = current_date - 1 where id = pg_temp.item('Term NOFO');
select is(array[(select (source_changed_at is not null)::text from grant_ai_use_rules where item_id = pg_temp.item('Term NOFO')),
                pg_temp.notes('grant_ai_rule_check:' || pg_temp.item('Term NOFO'))],
  array['true', 'AA FA 1'], 'I-2: an edit to the licence term alone re-judges the rule: source_changed_at is set and the agency is told');
update grant_ai_use_rules set source_changed_at = null where item_id = pg_temp.item('Term NOFO');
select is(pg_temp.scope('g-term'), 'strategy_outline_review_only not_stated',
  'I-2: a permissive rule on an item whose licence term ended yesterday gives strategy only, by the gate''s own date check');
set local role authenticated;
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select is(pg_temp.scope('g-term'), 'strategy_outline_review_only not_stated', 'I-2: the same for the staff member (security invoker)');
reset role;

select * from finish();
rollback;
