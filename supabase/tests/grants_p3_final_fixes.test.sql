begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(32);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 final fix wave part 1 (final-review.md I-1 to I-4, M-1, M-2; task-fr1-brief.md; 20261115005200_grants_final_fixes.sql):
--  * I-1 (b): grant_brief_request refuses while a re-check of the application is queued or running (GR058);
--  * I-1 (c): grant_brief_reuse keeps the inputs call 0 read; grant_brief_save names what changed since (p.changed) and keeps a brief whose
--    cited fact was rejected during the build (stale, never 23514); a person's claim on that fact is still refused; grant_brief_fail clears
--    the kept inputs and says what changed before call 0;
--  * I-2: an AI-use rule approved, superseded or whose source changed marks the grant's ready and approved briefs stale (that agency's for a
--    program-level rule, every agency's for a funder-level one), once per change; the save compares the rule the build read;
--  * I-3: who is told: the brief's requester and approver beside the assigned staff, the owners and admins when no one is assigned (an owner
--    alone is told), the outcome of an approval and a brief sent back; grant_profile_notify's same gap;
--  * M-1: a research job's failure names its grant and opens its Research page; a failed build_brief job adds no second notice.
-- Fixtures (superuser; rolled back): agency A (AA admin, AO owner, AS staff assigned to client FA and to workspace W1) with FA's workspaces
-- W1 (K1, AS assigned) and W2 (K2, nobody assigned); agency B (BA admin) with FB's workspace WB (nobody assigned). Grants g-final (its funder
-- F, an approved research version), g-other and g-aud.

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'),
  ('55555555-5555-5555-5555-555555555555'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'), ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
insert into companies (client_id, name) select c.id, v.k from clients c join (values ('FA', 'K1'), ('FA', 'K2'), ('FB', 'KB')) v (n, k) on v.n = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, '55555555-5555-5555-5555-555555555555' from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'K1';
insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('fed:test-final', 'A test funder', 'federal_agency', 'live', 'https://grants.gov');
insert into grant_funder_codes (source_key, code, funder_id) select 'grants_gov', 'TST-FINAL', id from grant_funders where funder_key = 'fed:test-final';
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, funder_code)
  select 'grants_gov', v.s, 'live', 'https://api.grants.gov', 'Grant ' || v.s, 'https://grants.gov/search-results-detail/' || v.s, 'posted', 'h-' || v.s, v.code
  from (values ('g-final', 'TST-FINAL'), ('g-other', null), ('g-aud', null)) v (s, code);
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, v.stage, v.decision
  from (values ('K1', 'g-final', 'strategy_in_progress', 'needs_verification'), ('K2', 'g-final', 'strategy_in_progress', 'needs_verification'),
               ('KB', 'g-final', 'strategy_in_progress', 'needs_verification'), ('K1', 'g-other', 'strategy_approval', 'needs_verification'),
               ('K2', 'g-other', 'strategy_approval', 'eligible'), ('K1', 'g-aud', 'strategy_approval', 'needs_verification'),
               ('K2', 'g-aud', 'strategy_in_progress', 'needs_verification')) v (k, g, stage, decision)
  join companies k on k.name = v.k join grant_workspaces w on w.company_id = k.id join grant_opportunities o on o.source_id = v.g;

-- security definer: these look up rows the caller may not read
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
create function pg_temp.client(p_name text) returns bigint language sql security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$
  select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.app(p_company text, p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a join public.grant_workspaces w on w.id = a.workspace_id join public.companies k on k.id = w.company_id
  where k.name = p_company and a.opportunity_id = pg_temp.grant_id(p_grant) $$;
-- a brief written as the worker leaves it: building (no hash), or built (ready or approved) an hour ago
create function pg_temp.brief(p_company text, p_grant text, p_version int, p_status text, p_requested text, p_approved text default null,
                              p_submitted text default null, p_cap text default 'investigate') returns bigint language sql security definer as $$
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap,
                                            requested_by, approved_by, approved_at, recommendation, submitted_by, submitted_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, p_version, p_status, repeat(to_hex(p_version % 16), 64),
         case when p_status <> 'building' then now() - interval '1 hour' end, p_cap, p_requested::uuid, p_approved::uuid,
         case when p_approved is not null then now() end, case when p_status = 'approved' then 'investigate' end, p_submitted::uuid,
         case when p_submitted is not null then now() - interval '30 minutes' end
  from public.grant_applications a where a.id = pg_temp.app(p_company, p_grant)
  returning id $$;
create function pg_temp.status(p_id bigint) returns text language sql security definer as $$
  select status || coalesce(': ' || stale_reason, '') from public.grant_strategy_briefs where id = p_id $$;
-- what each person was told under keys like p_key, as "user: text"
create function pg_temp.told(p_key text) returns text[] language sql security definer as $$
  select coalesce(array_agg(left(n.user_id::text, 1) || ': ' || n.text order by n.user_id, n.id), '{}') from public.notifications n where n.engine_key like p_key $$;
create function pg_temp.fact(p_claim text) returns bigint language sql security definer as $$ select id from public.grant_facts where claim = p_claim $$;

-- g-final's research: its NOFO and its funder's guide, one read version and section each; a ready version approved by agency A
insert into grant_knowledge_items (scope, funder_id, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select v.scope, case when v.scope = 'funder' then (select id from grant_funders where funder_key = 'fed:test-final') end,
         case when v.scope = 'program' then pg_temp.grant_id('g-final') end, v.doc, v.title, 'https://grants.gov/g-final/' || v.doc,
         'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://grants.gov'
  from (values ('funder', 'policy_guide', 'Final guide'), ('program', 'nofo', 'Final NOFO')) v (scope, doc, title);
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, md5(title) || md5(title), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items where title in ('Final guide', 'Final NOFO');
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Program rules', 0, char_length(t.body), md5(t.body) || md5(i.title), t.body
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id
  cross join (select 'Applicants may use AI tools to help draft the narrative sections of the application. State that AI tools helped draft the narrative.' as body) t
  where i.title in ('Final guide', 'Final NOFO');
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title in ('Final guide', 'Final NOFO');
select set_config('app.grants_seed', 'on', true);
insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  select pg_temp.grant_id('g-final'), 1, 'ready', repeat('a', 64),
         array(select v.id from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title = 'Final NOFO'), 'live';
select set_config('app.grants_seed', '', true);
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, removed_item_ids, licence_checked, reviewed_at, approved_at)
  select pg_temp.agency('agency-a'), f.id, f.inputs_hash, '{}', true, now(), now() from grant_funder_profiles f where f.opportunity_id = pg_temp.grant_id('g-final');

-- ---------------------------------------------------------------- I-1 (b): no brief while a re-check waits

delete from grant_jobs where kind = 'recheck';
select private.grant_recheck_enqueue(pg_temp.app('K1', 'g-final'), pg_temp.client('FA'), 'review_approved');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_brief_request(pg_temp.app('K1', 'g-final'))$$, 'GR058', 'Being recalculated. Try again in a minute.',
  'I-1 (b): while a re-check of the application is queued, no brief is asked for (it would read the check the re-check replaces)');
reset role;
update grant_jobs set status = 'running' where dedupe_key = 'recheck:application:' || pg_temp.app('K1', 'g-final');
select private.grant_recheck_enqueue(pg_temp.app('K1', 'g-final'), pg_temp.client('FA'), 'fact_change'); -- the one after it waits on :next
update grant_jobs set status = 'done' where dedupe_key = 'recheck:application:' || pg_temp.app('K1', 'g-final');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_brief_request(pg_temp.app('K1', 'g-final'))$$, 'GR058', null, 'nor while the next re-check waits behind a running one');
reset role;
update grant_jobs set status = 'done' where kind = 'recheck';
select private.grant_recheck_enqueue(pg_temp.app('K2', 'g-final'), pg_temp.client('FA'), 'review_approved');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_brief_request(pg_temp.app('K1', 'g-final'))$$,
  'once the re-check has run the brief is asked for; another application''s re-check does not hold it');
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------- I-2: an AI-use rule changed

-- ready briefs of g-final for agency A (W1) and agency B (WB), and one of g-other, which no rule of g-final or its funder reaches
select pg_temp.brief('K1', 'g-final', 2, 'ready', '55555555-5555-5555-5555-555555555555');
select pg_temp.brief('KB', 'g-final', 1, 'ready', '44444444-4444-4444-4444-444444444444');
select pg_temp.brief('K1', 'g-other', 1, 'ready', '55555555-5555-5555-5555-555555555555', null, '22222222-2222-2222-2222-222222222222');
create function pg_temp.b(p_company text, p_grant text, p_version int) returns bigint language sql security definer as $$
  select id from public.grant_strategy_briefs where application_id = pg_temp.app(p_company, p_grant) and version = p_version $$;
create function pg_temp.rule_ai(p_title text, p_rule text) returns bigint language sql security definer as $$
  insert into public.grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text, recorded_by)
  select i.funder_id, i.opportunity_id, case when i.opportunity_id is not null then pg_temp.agency('agency-a') end, p_rule, i.id, s.id,
         'Applicants may use AI tools to help draft the narrative sections of the application.', i.source_url,
         case when p_rule = 'disclosure_required' then 'State that AI tools helped draft the narrative.' end, '22222222-2222-2222-2222-222222222222'
  from public.grant_knowledge_items i join public.grant_knowledge_sections s on s.item_id = i.id where i.title = p_title
  returning id $$;
create temp table rules as select pg_temp.rule_ai('Final NOFO', 'allowed') as program, pg_temp.rule_ai('Final guide', 'disclosure_required') as funder;
select is(array[pg_temp.status(pg_temp.b('K1', 'g-final', 2)), pg_temp.status(pg_temp.b('KB', 'g-final', 1))], array['ready', 'ready'],
  'recording a rule (not yet approved) changes no brief');
update grant_ai_use_rules set approved_by = '22222222-2222-2222-2222-222222222222', approved_at = now() where id = (select program from rules);
select is(array[pg_temp.status(pg_temp.b('K1', 'g-final', 2)), pg_temp.status(pg_temp.b('KB', 'g-final', 1)), pg_temp.status(pg_temp.b('K1', 'g-other', 1))],
  array['stale: The funder''s rule on AI-written text changed.', 'ready', 'ready'],
  'I-2: approving agency A''s rule for g-final marks agency A''s brief of g-final stale; agency B''s and another grant''s are left');
select is(pg_temp.told('grant_brief_stale:ai_rule:' || (select program from rules) || ':%'),
  array['5: The strategy brief for Grant g-final is out of date. The funder''s rule on AI-written text changed.'],
  'and the workspace''s staff, who asked for it, are told once');
update grant_ai_use_rules set approved_by = '22222222-2222-2222-2222-222222222222', approved_at = now() where id = (select funder from rules);
select is(array[pg_temp.status(pg_temp.b('KB', 'g-final', 1)), pg_temp.status(pg_temp.b('K1', 'g-other', 1))],
  array['stale: The funder''s rule on AI-written text changed.', 'ready'],
  'a funder-level rule approved marks the briefs of the funder''s grants stale in every agency, and no other grant''s');
update grant_strategy_briefs set status = 'ready', stale_reason = null where id = pg_temp.b('K1', 'g-final', 2);
update grant_ai_use_rules set source_changed_at = now() where id = (select program from rules);
update grant_strategy_briefs set status = 'ready', stale_reason = null where id = pg_temp.b('K1', 'g-final', 2);
update grant_ai_use_rules set superseded_by = (select funder from rules), superseded_at = now(), superseded_note = 'The funder''s own rule applies.'
  where id = (select program from rules);
select is((select count(distinct n.engine_key)::int from notifications n where n.engine_key like 'grant_brief_stale:ai_rule:' || (select program from rules) || ':%'), 3,
  'its source changing and its replacement are each a change of their own: one notice per change (approved, source changed, superseded)');

-- the save compares the rule the build read with the rule now, as it compares the funder
create function pg_temp.scope(p_app bigint) returns jsonb language sql security definer as $$
  select jsonb_build_object('id', s.rule_id, 'rule', s.rule) from public.grant_ai_drafting_scope(p_app) s $$;
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
  select w.client_id, w.id, v.k, v.claim, v.value::jsonb, 'staff_entry', 'confirmed', '55555555-5555-5555-5555-555555555555', now(), 'Seen on the payroll'
  from grant_workspaces w join companies k on k.id = w.company_id
  cross join (values ('employees', 'The customer has 11 employees.', '{"count": 11, "basis": "employees"}'), ('state', 'Located in Texas.', '"TX"')) v (k, claim, value)
  where k.name = 'K1';
-- a save of one code verified fact on a fact (read as confirmed by the build), a note for each of the other eleven sections, and what else the
-- worker passes
create function pg_temp.save_p(p_fact text, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('claims', jsonb_build_array(jsonb_build_object('key', 'e1', 'section', 'eligibility', 'claim_type', 'verified_fact', 'origin', 'code',
      'text', 'The customer has its staff.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact(p_fact))))),
    'section_notes', (select jsonb_object_agg(s, 'no_supported_claims') from unnest(array['mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses',
                                                                                       'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation']) s),
    'facts_used', jsonb_build_array(jsonb_build_object('id', pg_temp.fact(p_fact), 'state', 'confirmed', 'confirmed_at', null, 'evidence_gone', false)),
    'dropped', 0, 'recommendation_proposed', null, 'recommendation_cap', 'investigate', 'prompt_version', 'brief-2', 'schema_version', 's1') || p_more $$;
select pg_temp.brief('K1', 'g-final', 3, 'building', '55555555-5555-5555-5555-555555555555');
select pg_temp.brief('K1', 'g-final', 4, 'building', '55555555-5555-5555-5555-555555555555');
select grant_brief_save(pg_temp.b('K1', 'g-final', 3), pg_temp.save_p('Located in Texas.', jsonb_build_object('ai_rule', pg_temp.scope(pg_temp.app('K1', 'g-final')))));
select grant_brief_save(pg_temp.b('K1', 'g-final', 4), pg_temp.save_p('Located in Texas.', '{"ai_rule": {"id": null, "rule": "not_stated"}}'));
select is(array[pg_temp.status(pg_temp.b('K1', 'g-final', 3)), pg_temp.status(pg_temp.b('K1', 'g-final', 4))],
  array['superseded', 'stale: The funder''s rule on AI-written text changed while it was built.'],
  'I-2: a save on the rule in force is ready (superseded here by the next); one whose build read another rule is kept and marked stale');

-- ---------------------------------------------------------------- I-1 (c): a change after call 0 never ends the build

select pg_temp.brief('K1', 'g-final', 5, 'building', '55555555-5555-5555-5555-555555555555');
update grant_strategy_briefs set inputs_hash = null where id = pg_temp.b('K1', 'g-final', 5);
set local role service_role;
select is(grant_brief_reuse(pg_temp.b('K1', 'g-final', 5), repeat('e', 64), '{"applicationId": 1}'), null::bigint, 'call 0 finds no earlier brief built from its inputs');
reset role;
select is((select inputs from grant_brief_build_inputs where brief_id = pg_temp.b('K1', 'g-final', 5)), '{"applicationId": 1}'::jsonb,
  'I-1 (c): and the building brief keeps the inputs call 0 read, which every later call builds from');
select throws_ok(format($$select grant_brief_reuse(%s, %L, '[]')$$, pg_temp.b('K1', 'g-final', 5), repeat('e', 64)), '22023', null, 'inputs are an object');
select throws_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.b('K1', 'g-final', 5), pg_temp.save_p('Located in Texas.', '{"changed": ["weather"]}')),
  '22023', null, 'a change is one of the parts of the inputs');
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.b('K1', 'g-final', 5), pg_temp.save_p('Located in Texas.', '{"changed": ["check", "facts"]}')),
  'a save whose inputs changed since call 0 keeps the paid work');
select is(array[pg_temp.status(pg_temp.b('K1', 'g-final', 5)), (select inputs::text from grant_brief_build_inputs where brief_id = pg_temp.b('K1', 'g-final', 5))],
  array['stale: The eligibility check and the facts it read changed while it was built.', null],
  'and names each change in its stale reason; the kept inputs are cleared');
select is(pg_temp.told('grant_brief_stale_at_save:' || pg_temp.b('K1', 'g-final', 5) || ':%'),
  array['5: The strategy brief for Grant g-final was built, but it is already out of date: the eligibility check and the facts it read changed while it was built. Build it again on the Strategy page before it is approved.'],
  'its requester, the workspace''s staff, is told once that it is already out of date');

-- a fact a code claim cites rejected while the brief was built
select pg_temp.brief('K1', 'g-final', 6, 'building', '55555555-5555-5555-5555-555555555555');
update grant_facts set state = 'rejected', rejected_by = '22222222-2222-2222-2222-222222222222', rejected_at = now(), reject_note = 'Not on the payroll'
  where claim = 'The customer has 11 employees.';
-- p_read: the save tells it the facts the build read as usable (facts_read); without them nothing is known of the build
create function pg_temp.valid(p_origin text, p_read boolean) returns text language sql as $$
  select private.grant_claim_valid(jsonb_build_object('brief_id', pg_temp.b('K1', 'g-final', 6), 'claim_type', 'verified_fact', 'origin', p_origin,
                                                      'text', 'The customer has its staff.', 'computed', null, 'needed_fact_key', null, 'needed_doc_kind', null, 'needed_other', null)
                                   || case when p_read then jsonb_build_object('facts_read', jsonb_build_array(pg_temp.fact('The customer has 11 employees.'))) else '{}' end,
                                   jsonb_build_array(jsonb_build_object('kind', 'fact', 'fact_id', pg_temp.fact('The customer has 11 employees.'))), pg_temp.agency('agency-a')) $$;
select is(array[pg_temp.valid('code', true), pg_temp.valid('model', true), pg_temp.valid('staff', true), pg_temp.valid('code', false)],
  array[null, null, 'fact_not_usable', 'fact_not_usable']::text[],
  'I-1 (c): a code or model claim on a fact its build read as usable and that was rejected since is the save''s to judge; a person''s claim on it, and a claim on a fact never read as usable, are still refused');
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.b('K1', 'g-final', 6), pg_temp.save_p('The customer has 11 employees.')),
  'the save is not refused (23514) after the paid calls');
select is(pg_temp.status(pg_temp.b('K1', 'g-final', 6)), 'stale: A fact it cites changed while it was built.', 'the brief is kept, out of date, with why');

-- before call 0 nothing was paid: inputs_changed, in words that name what call 0 compares
select pg_temp.brief('K1', 'g-final', 7, 'building', '55555555-5555-5555-5555-555555555555');
insert into grant_brief_build_inputs (brief_id, inputs) values (pg_temp.b('K1', 'g-final', 7), '{"applicationId": 1}');
select grant_brief_fail(pg_temp.b('K1', 'g-final', 7), 'inputs_changed');
select is(array[(select b.status || ' ' || coalesce((select i.inputs::text from grant_brief_build_inputs i where i.brief_id = b.id), 'none')
                 from grant_strategy_briefs b where b.id = pg_temp.b('K1', 'g-final', 7)),
                (pg_temp.told('grant_brief_failed:' || pg_temp.b('K1', 'g-final', 7) || ':%'))[1]],
  array['failed none', '2: The strategy brief for Grant g-final could not be built: the funder research or the grant''s official record changed before it started. Ask for it again.'],
  'a failed brief keeps no inputs, and its words say what changed before it started');

-- ---------------------------------------------------------------- I-3: who is told

-- an approved brief of W1 (assigned: AS), asked for by AO and approved by AA: all three are told; a system change, so no one is the actor
select pg_temp.brief('K1', 'g-final', 8, 'approved', '33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222');
select private.grant_briefs_stale(array[pg_temp.b('K1', 'g-final', 8)], 'A test change.', 'grant_brief_stale:test:1');
select is(pg_temp.told('grant_brief_stale:test:1:%'),
  array['2: The strategy brief for Grant g-final is out of date. A test change.', '3: The strategy brief for Grant g-final is out of date. A test change.',
        '5: The strategy brief for Grant g-final is out of date. A test change.'],
  'I-3: the brief''s requester and approver are told beside the assigned staff');
-- an owner running the desk alone: W2 has nobody assigned; AO asked for the brief
select pg_temp.brief('K2', 'g-aud', 1, 'ready', '33333333-3333-3333-3333-333333333333');
select private.grant_briefs_stale(array[pg_temp.b('K2', 'g-aud', 1)], 'A test change.', 'grant_brief_stale:test:2');
select is(pg_temp.told('grant_brief_stale:test:2:%'),
  array['2: The strategy brief for Grant g-aud is out of date. A test change.', '3: The strategy brief for Grant g-aud is out of date. A test change.'],
  'with nobody assigned to the workspace, the owner who runs it alone is told, and so are the other owners and admins');
update grant_strategy_briefs set status = 'ready', stale_reason = null where id = pg_temp.b('K2', 'g-aud', 1);
select private.grant_briefs_stale(array[pg_temp.b('K2', 'g-aud', 1)], 'A test change.', 'grant_brief_stale:test:2');
select is((select array_agg(n.repeats order by n.user_id) from notifications n where n.engine_key like 'grant_brief_stale:test:2:%'), array[2, 2],
  'the same change again is a repeat of each person''s one notice, not a second notice');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
update grant_strategy_briefs set status = 'ready', stale_reason = null where id = pg_temp.b('K2', 'g-aud', 1);
select private.grant_briefs_stale(array[pg_temp.b('K2', 'g-aud', 1)], 'A test change.', 'grant_brief_stale:test:3');
select set_config('request.jwt.claims', '', true);
select is(pg_temp.told('grant_brief_stale:test:3:%'), array['2: The strategy brief for Grant g-aud is out of date. A test change.'],
  'the person who made the change is not told of it');

-- an approval tells the submitter and the assigned staff the outcome and the next step, never the approver
delete from grant_jobs;
select pg_temp.brief('K1', 'g-other', 2, 'ready', '55555555-5555-5555-5555-555555555555', null, '55555555-5555-5555-5555-555555555555');
select pg_temp.brief('K1', 'g-aud', 1, 'ready', '55555555-5555-5555-5555-555555555555', null, '33333333-3333-3333-3333-333333333333');
select pg_temp.brief('K2', 'g-other', 1, 'ready', '33333333-3333-3333-3333-333333333333', null, '33333333-3333-3333-3333-333333333333', 'proceed');
insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version, trigger, checked_at)
  select client_id, workspace_id, id, opportunity_id, 'eligible', 'open', 'h-g-other', 'grants-eligibility-1', 'manual', now() from grant_applications where id = pg_temp.app('K2', 'g-other');
update grant_applications a set latest_check_id = c.id from grant_eligibility_checks c where c.application_id = a.id and a.id = pg_temp.app('K2', 'g-other');
insert into grant_step_signoffs (client_id, workspace_id, application_id, step_key, kind, person_name, person_role, note)
  select client_id, workspace_id, id, s, 'client_confirmed', 'Bree Synthetic', 'Owner of the bakery', 'Read to the owner on a call (synthetic).'
  from grant_applications cross join unnest(array['objectives', 'budget']) s where id = pg_temp.app('K2', 'g-other');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select grant_brief_approve(pg_temp.b('K1', 'g-other', 2), 'investigate', null);
select grant_brief_approve(pg_temp.b('K1', 'g-aud', 1), 'decline', null);
select grant_brief_approve(pg_temp.b('K2', 'g-other', 1), 'proceed', null);
reset role;
select set_config('request.jwt.claims', '', true);
select is(pg_temp.told('grant_brief_approved:%'),
  array['3: The strategy brief for Grant g-aud was approved: Decline. Next: withdraw the application.',
        '3: The strategy brief for Grant g-other was approved: Proceed. Next: start writing.',
        '5: The strategy brief for Grant g-other was approved: Investigate further. Next: check what the brief lists, then build it again.',
        '5: The strategy brief for Grant g-aud was approved: Decline. Next: withdraw the application.'],
  'I-3: the submitter and the assigned staff are told each outcome and its next step, once; the approver is not');
select is((select array_agg(distinct n.link) from notifications n where n.engine_key like 'grant_brief_approved:' || pg_temp.b('K1', 'g-aud', 1) || ':%'),
  array['/clients/' || pg_temp.client('FA') || '/grants/applications/' || pg_temp.app('K1', 'g-aud')],
  'a Decline opens the application, where Withdraw is');
-- sent back: the move from strategy_approval to strategy work tells the newest brief's submitter and the assigned staff, not the person moving it
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_application_stage_move(pg_temp.app('K1', 'g-aud'), 'strategy_in_progress', null);
reset role;
select set_config('request.jwt.claims', '', true);
select is(pg_temp.told('grant_brief_sent_back:%'), array['3: The strategy brief for Grant g-aud was sent back. Next: build the brief again.'],
  'a brief sent back tells its submitter what comes next; the staff member who moved it is not told');

-- grant_profile_notify's same gap: a workspace with nobody assigned tells its client's owners and admins
select private.grant_profile_notify(pg_temp.grant_id('g-final'), null, 'Funder research for Grant g-final is ready to review.', 'grant_profile_test:1');
select is((select array_agg(left(n.user_id::text, 1) || ' ' || (select c.name from clients c where c.id = n.client_id) order by n.user_id) from notifications n
           where n.engine_key like 'grant_profile_test:1:%'),
  array['2 FA', '3 FA', '4 FB', '5 FA'],
  'the research notice reaches W1''s staff, and the owners and admins of W2''s and WB''s clients, where nobody is assigned');

-- ---------------------------------------------------------------- M-1: a research job's failure

insert into grant_jobs (kind, payload, client_id, status, attempts, last_error_code)
  select v.k, v.p, pg_temp.client('FA'), 'failed', 6, 'model_error'
  from (values ('infer_profile', jsonb_build_object('opportunity_id', pg_temp.grant_id('g-final'))),
               ('extract_section', jsonb_build_object('opportunity_id', pg_temp.grant_id('g-final'), 'section_id', 1)),
               ('fetch_official_document', jsonb_build_object('item_id', (select id from grant_knowledge_items where title = 'Final NOFO'))),
               ('build_brief', jsonb_build_object('brief_id', pg_temp.b('K1', 'g-final', 3), 'call', 2)),
               ('infer_profile', '{"opportunity_id": 0}'::jsonb)) v (k, p);
select private.grant_job_failed(j) from grant_jobs j where j.client_id = pg_temp.client('FA') and j.status = 'failed' order by j.id;
create function pg_temp.failed(p_kind text) returns text[] language sql security definer as $$
  select coalesce(array_agg(distinct n.text || ' -> ' || n.link), '{}') from public.notifications n where n.engine_key like 'grant_job_failed:' || p_kind || ':%' $$;
select is(pg_temp.failed('infer_profile'),
  array['A grant background job failed (error model_error). -> /clients/' || pg_temp.client('FA') || '/grants/sources',
        'The funder research for Grant g-final could not be finished (error model_error). The sections already read are kept. Open its Research page to start it again. -> /clients/'
          || pg_temp.client('FA') || '/grants/' || pg_temp.grant_id('g-final') || '/research'],
  'M-1: a failed research run names its grant and opens its Research page; one whose grant is not known keeps the general words');
select is(pg_temp.failed('extract_section') || pg_temp.failed('fetch_official_document'),
  array['A section of Grant g-final''s documents could not be read (error model_error). The other sections stand. Open its Research page to try again, or add the items by hand. -> /clients/'
          || pg_temp.client('FA') || '/grants/' || pg_temp.grant_id('g-final') || '/research',
        'An official document of Grant g-final could not be read (error model_error). What was read before is kept. Open its Research page to check its documents, and add what a document says by hand from the official page. -> /clients/'
          || pg_temp.client('FA') || '/grants/' || pg_temp.grant_id('g-final') || '/research'],
  'a section that could not be read and a document that could not be fetched each name the grant, in words of their own');
select is((select count(*)::int from notifications n where n.engine_key like 'grant_job_failed:build_brief%'), 0,
  'a failed build_brief job adds no notice of its own: grant_brief_fail already told who asked, and the owners and admins');
select is((select count(distinct n.user_id)::int from notifications n where n.engine_key like 'grant_job_failed:infer_profile:' || pg_temp.grant_id('g-final') || ':%'), 2,
  'the client''s owner and admin are each told once');

select * from finish();
rollback;
