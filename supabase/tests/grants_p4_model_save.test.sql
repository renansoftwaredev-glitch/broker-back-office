begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(60);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 10 (spec §7.1, §10.5; contract §8.1): the model's section save behind Phase 3's AI-use gate, asking for a
-- draft, and ending a request without one. Fixtures (superuser; rolled back): agency 1 with O owner, S staff assigned to client F (funding)
-- and its workspace W, U staff not assigned; funder us:t-p4m (grants_gov code T-P4M) and a fixture grant of it; an application at drafting
-- with a fixture input I (refs fact:-101, claim:-301, item:-201) and a confirmed proposal P with sections Narrative (at most 50 words) and
-- Summary. The funder's AI rules are written as the database owner (Phase 3's seeds write none, T15-g), each citing the stored text of a
-- notice of that funder (T15-e: an allowed rule needs stored text). Runs are written as the owner.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
    (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
            ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'X' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '44444444-4444-4444-4444-444444444444' from grant_workspaces;
insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:t-p4m', 'Test Funder', 'federal_agency', 'live', 'tests');
insert into grant_funder_codes (source_key, code, funder_id) select 'grants_gov', 'T-P4M', id from grant_funders where funder_key = 'us:t-p4m';
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash, funder_code)
  values ('grants_gov', 'p4-model-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/p4m', 'posted', 'h1', 'T-P4M');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'drafting' from grant_workspaces w, grant_opportunities o where o.source_id = 'p4-model-fixture';
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a;
select set_config('app.grants_seed', 'off', true);
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select i.client_id, i.workspace_id, i.id, v.k, v.kind, v.ct, v.t, v.t, repeat('b', 64), v.u from grant_writer_inputs i,
    (values ('fact:-101', 'fact', 'verified_fact', 'Springfield Food Bank served 1,020 clients in 2023.', 'fact'),
            ('claim:-301', 'claim', 'reasonable_analysis', 'We will train 40 health workers by 2027.', 'plan'),
            ('item:-201', 'item', 'historical_pattern', 'Past awards went to applicants with 3 partners.', 'basis_only')) v (k, kind, ct, t, u);
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin, plan_confirmed_by, plan_confirmed_at, plan_hash)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'fixture', '44444444-4444-4444-4444-444444444444', now(), repeat('d', 64) from grant_writer_inputs i;
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys, limit_kind, limit_value, limit_ref_key)
  select p.client_id, p.workspace_id, p.id, v.pos, v.k, v.t, array['fact:-101'], v.lk, v.lv, v.lr from grant_proposals p,
    (values (1, 'narrative', 'Narrative', 'words', 50, 'item:-1'), (2, 'summary', 'Summary', null, null, null), (3, 'other', 'Other', null, null, null))
      v (pos, k, t, lk, lv, lr);
-- the funder's notice an AI rule cites: live, public domain, with stored text
insert into grant_knowledge_items (scope, funder_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'funder', id, 'notice', 'P4M AI notice', 'https://example.org/p4m/ai-notice', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests'
  from grant_funders where funder_key = 'us:t-p4m';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, repeat('e', 64), 'read', true, '{0}', 'tests', 'live' from grant_knowledge_items where title = 'P4M AI notice';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Use of AI', 0, 90, repeat('f', 64), 'Applicants may use AI tools to prepare any part of this application and stay responsible for it.'
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title = 'P4M AI notice';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'P4M AI notice';

create temp table fx as
select p.id as px, p.input_id as ix, p.client_id as cx, p.application_id as ax,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 1) as s1,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 2) as s2,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 3) as s3,
       (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'P4M AI notice') as ks,
       (select id from grant_funders where funder_key = 'us:t-p4m') as fu
from grant_proposals p;
grant select on fx to authenticated, service_role;
-- runs: two answered section_write runs of Narrative, a refused one, and Summary's
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, workflow, prompt_version, outcome, error_code)
  select p.client_id, p.workspace_id, p.application_id, p.id, v.s, 'section_write', 'write-1', v.o, v.c
  from grant_proposals p, fx, lateral (values (fx.s1, 'ok', null), (fx.s1, 'ok', null), (fx.s1, 'refused', 'AI_REFUSED'), (fx.s2, 'ok', null)) v (s, o, c);
create temp table rn as
select (select min(id) from grant_writing_runs where section_id = fx.s1 and outcome = 'ok') as r1,
       (select max(id) from grant_writing_runs where section_id = fx.s1 and outcome = 'ok') as r2,
       (select id from grant_writing_runs where outcome = 'refused') as rbad,
       (select id from grant_writing_runs where section_id = fx.s2) as rother
from fx;
grant select on rn to authenticated, service_role;
create temp table bd (name text primary key, j jsonb);
grant select on bd to authenticated, service_role;
insert into bd values
  ('m1', '{"paragraphs": [{"sentences": [
             {"id": 1, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": ["fact:-101"]},
             {"id": 2, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["claim:-301"]}]},
           {"sentences": [{"id": 3, "text": "Information needed: the number of staff.", "kind": "gap", "cites": [], "gap": {"factKey": "employees"}}]}]}'),
  ('unknown', '{"paragraphs": [{"sentences": [{"id": 1, "text": "The food bank serves the county.", "kind": "fact", "cites": ["fact:-101", "fact:-999"]}]}]}'),
  ('short', '{"paragraphs": [{"sentences": [{"id": 1, "text": "This section describes the need.", "kind": "framing", "cites": []}]}]}');
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.b(p_name text) returns jsonb language sql as $$ select j from bd where name = p_name $$;
-- the rule the gate reads: one approved funder-level rule, as the database owner writes it
create function pg_temp.rule(p_rule text) returns bigint language sql as $$
  insert into public.grant_ai_use_rules (funder_id, rule, item_id, section_id, quote, source_url, approved_at)
  select fx.fu, p_rule, s.item_id, s.id, 'Applicants may use AI tools to prepare any part of this application', 'https://example.org/p4m/ai-notice', now()
  from fx join public.grant_knowledge_sections s on s.id = fx.ks
  returning id
$$;
create function pg_temp.staff_save() returns bigint language sql as $$
  select public.grant_section_version_save(fx.s2, pg_temp.b('short'), 'manual_edit',
    (select s.current_version_id from public.grant_proposal_sections s where s.id = fx.s2), '[]') from fx
$$;
create function pg_temp.told() returns text language sql as $$
  select n.text from public.notifications n where n.engine_key = 'grant_section_write:' || (select s1 from fx) || ':44444444-4444-4444-4444-444444444444'
$$;
grant execute on function pg_temp.as_user(text), pg_temp.b(text), pg_temp.staff_save() to authenticated, service_role;

-- ---------------------------------------------------------------- who may call

select is(array[has_function_privilege('service_role', 'public.grant_section_version_save_model(bigint, jsonb, text, bigint, bigint, jsonb, int)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_section_version_save_model(bigint, jsonb, text, bigint, bigint, jsonb, int)', 'execute'),
                has_function_privilege('anon', 'public.grant_section_version_save_model(bigint, jsonb, text, bigint, bigint, jsonb, int)', 'execute'),
                has_function_privilege('service_role', 'public.grant_section_write_end(bigint, bigint, text, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_section_write_end(bigint, bigint, text, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_section_write_request(bigint, text)', 'execute'),
                has_function_privilege('service_role', 'public.grant_section_write_request(bigint, text)', 'execute'),
                has_function_privilege('anon', 'public.grant_section_write_request(bigint, text)', 'execute')],
  array[true, false, false, true, false, true, false, false],
  'the model save and the request end are the service role''s only; members ask for a draft');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_section_version_write', 'grant_section_write_ended', 'grant_writer_section_failed',
                                                          'grant_section_write_reason_clear')
             and not (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                      or has_function_privilege('service_role', p.oid, 'execute'))),
  array['grant_section_version_write', 'grant_section_write_ended', 'grant_section_write_reason_clear', 'grant_writer_section_failed']::text[],
  'the SQL helpers exist and no API role calls them');

-- ---------------------------------------------------------------- no rule recorded: GR046

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_write_request(s1, 'draft') from fx$$, 'GR046', null, 'no AI rule: asking for a draft is refused (GR046)');
reset role;
set local role service_role;
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'draft', (select r1 from rn), null, '[]', 2) from fx$$, 'GR046', null,
  'no AI rule: the model save is refused (GR046)');
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select pg_temp.staff_save()$$, 'no AI rule: a staff save still works');
reset role;
select is(array[(select count(*) from grant_jobs where kind = 'write_section'), (select count(*) from grant_section_versions where author_kind = 'model'),
                (select count(*) from grant_proposal_sections where write_requested_at is not null)], array[0, 0, 0]::bigint[],
  'a refused request queues nothing and marks nothing');

-- ---------------------------------------------------------------- an approved no_substantial_ai funder rule: GR043

create temp table rl as select pg_temp.rule('no_substantial_ai') as strict;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_write_request(s1, 'draft') from fx$$, 'GR043', null, 'no_substantial_ai: asking for a draft is refused (GR043)');
reset role;
set local role service_role;
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'draft', (select r1 from rn), null, '[]', 2) from fx$$, 'GR043', null,
  'no_substantial_ai: the model save is refused (GR043)');
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select pg_temp.staff_save()$$, 'no_substantial_ai: a staff save still works');
reset role;

-- ---------------------------------------------------------------- the rule replaced by an approved allowed one

update grant_ai_use_rules set superseded_by = pg_temp.rule('allowed'), superseded_at = now(), superseded_note = 'Replaced in a test'
  where id = (select strict from rl);
set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_section_write_request(s1, 'draft') from fx$$, '42501', null, 'unassigned staff cannot ask: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_write_request(s1, 'regenerate') from fx$$, '22023', null, 'a new draft of a section with no text: 22023');
select throws_ok($$select grant_section_write_request(s1, 'manual_edit') from fx$$, '22023', null, 'an action that is not the model''s: 22023');
select lives_ok($$select grant_section_write_request(s1, 'draft') from fx$$, 'allowed: assigned staff ask for a draft');
reset role;
select is((select jsonb_agg(jsonb_build_object('payload', j.payload, 'status', j.status, 'client', j.client_id = (select cx from fx), 'dedupe', j.dedupe_key))
           from grant_jobs j where j.kind = 'write_section'),
  (select jsonb_build_array(jsonb_build_object('payload', jsonb_build_object('proposalId', px, 'sectionId', s1, 'action', 'draft', 'parentVersionId', null),
                                               'status', 'queued', 'client', true, 'dedupe', null)) from fx),
  'one write_section job, its payload ids only, the parent the section''s current version (none)');
select is((select array[s.write_requested_by::text, (s.write_requested_at is not null)::text,
                        (select count(*) from audit_log a where a.action = 'grant_section.write_request' and a.object_id = s.id::text)::text]
           from grant_proposal_sections s where s.id = (select s1 from fx)),
  array['44444444-4444-4444-4444-444444444444', 'true', '1'], 'the section is marked asked by the requester, and the request is audited');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_write_request(s1, 'draft') from fx$$, '55000', null, 'a second request while one is open: 55000');
reset role;

-- ---------------------------------------------------------------- the model save

set local role service_role;
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'draft', (select rbad from rn), null, '[]', 2) from fx$$, '22023', null,
  'a run that did not answer: 22023');
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'draft', (select rother from rn), null, '[]', 2) from fx$$, '22023', null,
  'another section''s run: 22023');
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'manual_edit', (select r1 from rn), null, '[]', 2) from fx$$, '22023', null,
  'a staff action: 22023');
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'draft', (select r1 from rn),
                     (select current_version_id from grant_proposal_sections where id = s2), '[]', 2) from fx$$, '40001', null,
  'a parent that is not the section''s current version: 40001');
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('unknown'), 'draft', (select r1 from rn), null, '[]', 0) from fx$$, 'GR117',
  'This source is not part of the research this text was written from.', 'a cite outside the input: GR117, never stored as a flag');
select lives_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'draft', (select r1 from rn), null, '[]', 2) from fx$$,
  'allowed: the model save writes the draft');
reset role;
create temp table v1 as select v.* from grant_section_versions v where v.section_id = (select s1 from fx);
grant select on v1 to authenticated, service_role;
select is((select array[v.version_no::text, v.action, v.author_kind, (v.run_id = (select r1 from rn))::text, v.created_by::text, v.dropped::text,
                        v.flags::text, (v.input_id = (select ix from fx))::text, v.word_count::text, v.over_limit::text] from v1 v),
  array['1', 'draft', 'model', 'true', '44444444-4444-4444-4444-444444444444', '2', '[]', 'true', '20', 'false'],
  'version 1: the model''s, its run and dropped count, asked for by the requester, counted in SQL');
select is((select array_agg(c.sentence_id || ':' || c.ref_key order by c.sentence_id) from grant_section_cites c where c.version_id = (select id from v1)),
  array['1:fact:-101', '2:claim:-301'], 'a cite row for each source a sentence names');
select is((select array[(s.current_version_id = (select id from v1))::text, (s.write_requested_at is null)::text, coalesce(s.write_error, 'none')]
           from grant_proposal_sections s where s.id = (select s1 from fx)),
  array['true', 'true', 'none'], 'the section points at the draft, and the request is over');
select is((select array_agg(array[r.needed_fact_key, r.status, r.created_by::text]) from grant_writer_requests r where r.section_id = (select s1 from fx)),
  array[array['employees', 'open', '44444444-4444-4444-4444-444444444444']], 'the gap sentence opens a request, in the requester''s name');
select is(pg_temp.told(), 'Section Narrative is ready to review. 2 sentences were removed because they could not be traced to a source.',
  'the requester is told, with the dropped line');
select is((select link from notifications where engine_key like 'grant_section_write:%'),
  (select '/clients/' || cx || '/grants/applications/' || ax || '/writing/sections/' || s1 from fx), 'the notice links to the section');
set local role service_role;
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'regenerate', (select r1 from rn), (select id from v1), '[]', 0) from fx$$,
  '22023', null, 'a run that already holds a version: 22023');
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select pg_temp.staff_save()$$, 'allowed: a staff save still works');
reset role;

-- ---------------------------------------------------------------- a request that ends without a version

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_section_write_request(s1, 'regenerate') from fx;
reset role;
set local role service_role;
select throws_ok($$select grant_section_write_end(cx, s1, 'failed') from fx$$, '22023', null, 'the job ends with a run''s outcome, not_saved or changed: 22023');
select grant_section_write_end(cx + 1, s1, 'cap_reached') from fx;
reset role;
select is((select array[(write_requested_at is not null)::text, coalesce(write_error, 'none')] from grant_proposal_sections where id = (select s1 from fx)),
  array['true', 'none'], 'another client''s end changes nothing');
set local role service_role;
select grant_section_write_end(cx, s1, 'cap_reached') from fx;
reset role;
select is((select array[(write_requested_at is null)::text, write_error] from grant_proposal_sections where id = (select s1 from fx)),
  array['true', 'cap_reached'], 'the request ends with the run''s outcome');
select is(pg_temp.told(), 'Section Narrative could not be written: this month''s AI allowance is used up. An owner or admin can raise it.',
  'the requester is told what to do next');

-- a job that fails for good (here: its last try's lock ran out) ends the request it was queued for, and only that one
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_section_write_request(s1, 'regenerate') from fx;
reset role;
update grant_proposal_sections set write_requested_at = now() + interval '1 minute' where id = (select s1 from fx); -- as if asked after the job
update grant_jobs set status = 'failed', last_error_code = 'lock_expired' where kind = 'write_section' and status = 'queued';
select is((select array[(write_requested_at is not null)::text, coalesce(write_error, 'none')] from grant_proposal_sections where id = (select s1 from fx)),
  array['true', 'none'], 'an older job''s failure leaves a newer request open');
update grant_proposal_sections set write_requested_at = null where id = (select s1 from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_section_write_request(s1, 'regenerate') from fx;
reset role;
update grant_jobs set status = 'failed', last_error_code = 'lock_expired' where kind = 'write_section' and status = 'queued';
select is((select array[(write_requested_at is null)::text, write_error] from grant_proposal_sections where id = (select s1 from fx)),
  array['true', 'failed'], 'a job that failed for good ends its request as failed');
select is(pg_temp.told(), 'Section Narrative could not be written. Open it to try again, or write it by hand.', 'and the requester is told');

-- Task 11 (spec §11; rulings T11-b, T11-c): a guided edit editAllowed refused ends edit_refused with its reason, which the section keeps
-- for the editor, and the requester is told in the edit's own words; any other end of an edit in the usual ones, and the reason goes.
create function pg_temp.edit_ends(p_error text, p_reason text) returns text language plpgsql as $$
begin
  set local role authenticated;
  perform pg_temp.as_user('44444444-4444-4444-4444-444444444444');
  perform public.grant_section_write_request(fx.s1, 'improve_clarity') from fx;
  reset role;
  set local role service_role;
  perform public.grant_section_write_end(fx.cx, fx.s1, p_error, p_reason) from fx;
  reset role;
  return pg_temp.told() || ' | ' || (select coalesce(s.write_error, 'none') || ' ' || coalesce(s.write_error_reason, 'none')
                                    from public.grant_proposal_sections s, fx where s.id = fx.s1);
end $$;
select is(pg_temp.edit_ends('edit_refused', 'fact_changed'),
  'Section Narrative: This edit changed or added a fact, so it was not saved. Your text is unchanged. | edit_refused fact_changed',
  'an edit that changed a fact: edit_refused with its reason, and the requester is told nothing was saved');
select is(pg_temp.edit_ends('edit_refused', 'criterion_unanswered'),
  'Section Narrative: This edit left a criterion unanswered, so it was not saved. Your text is unchanged. | edit_refused criterion_unanswered',
  'an align that left a criterion unanswered: its own words');
select is(pg_temp.edit_ends('bad_output', null), 'Section Narrative could not be written. Open it to try again, or write it by hand. | bad_output none',
  'an edit cut off: the usual words, and the new request took the old reason away');
set local role service_role;
select throws_ok($$select grant_section_write_end(cx, s1, 'edit_refused', null) from fx$$, '22023', null, 'edit_refused with no reason: 22023');
select throws_ok($$select grant_section_write_end(cx, s1, 'bad_output', 'fact_changed') from fx$$, '22023', null, 'a reason with another end: 22023');
select throws_ok($$select grant_section_write_end(cx, s1, 'edit_refused', 'too_long') from fx$$, '22023', null, 'a reason that is not editAllowed''s: 22023');
reset role;
select throws_ok($$update grant_proposal_sections set write_error_reason = 'fact_changed' where id = (select s1 from fx)$$, '23514', null,
  'a reason stands only with edit_refused');

-- ---------------------------------------------------------------- AI-derived text carries the gate (fix round 1, ruling T10-c)

-- allowed: a hand edit on top of the model's draft and a restore of it are AI-derived; a restore of hand-written text is not
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_section_version_save(s1, pg_temp.b('short'), 'manual_edit', (select id from v1), '[]') from fx$$,
  'allowed: staff edit the model''s draft by hand');
select lives_ok($$select grant_section_version_save(s1, null, 'revert', (select id from v1), '[]') from fx$$, 'allowed: staff restore the model''s draft');
select lives_ok($$select grant_section_version_save(s2, null, 'revert', (select min(id) from grant_section_versions where section_id = s2), '[]') from fx$$,
  'allowed: staff restore hand-written text');
reset role;
-- the rule tightened: only hand-written text may be saved
update grant_ai_use_rules set superseded_by = pg_temp.rule('no_substantial_ai'), superseded_at = now(), superseded_note = 'Tightened in a test'
  where rule = 'allowed' and superseded_at is null;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_version_save(s1, null, 'revert', (select id from v1), '[]') from fx$$, 'GR043', null,
  'no_substantial_ai: restoring the model''s draft is refused (GR043)');
select throws_ok($$select grant_section_version_save(s1, pg_temp.b('short'), 'manual_edit', (select current_version_id from grant_proposal_sections where id = s1), '[]')
                   from fx$$, 'GR043', null, 'no_substantial_ai: a hand edit on top of AI-derived text is refused (GR043)');
select lives_ok($$select grant_section_version_save(s2, null, 'revert', (select min(id) from grant_section_versions where section_id = s2), '[]') from fx$$,
  'no_substantial_ai: hand-written text is still restored');
select lives_ok($$select grant_section_version_save(s3, pg_temp.b('short'), 'manual_edit', null, '[]') from fx$$,
  'no_substantial_ai: a version with no parent is saved');
-- Task 13 (T10-c): "Start this section over by hand" is the empty body with no parent, saved on top of any current version
select throws_ok($$select grant_section_version_save(s2, pg_temp.b('short'), 'manual_edit', null, '[]') from fx$$, '40001', null,
  'text with no parent on a section that has text is refused (40001): only the empty body starts over');
select lives_ok($$select grant_section_version_save(s1, '{"paragraphs": []}', 'manual_edit', null, '[]') from fx$$,
  'no_substantial_ai: AI-derived text is started over by hand (the empty body, no parent)');
select lives_ok($$select grant_section_version_save(s1, pg_temp.b('short'), 'manual_edit', (select current_version_id from grant_proposal_sections where id = s1), '[]')
                  from fx$$, 'no_substantial_ai: hand-written text is saved on top of the start over');
-- fix round 1 (review I3): a start over from a page opened before that hand save never blanks it; the empty body with no parent
-- replaces AI-derived text only
select throws_ok($$select grant_section_version_save(s1, '{"paragraphs": []}', 'manual_edit', null, '[]') from fx$$, '40001', null,
  'a start over on top of another person''s newer hand-written text is refused (40001)');
reset role;
select is((select array_agg(s.title || ' ' || v.version_no || ' ' || v.action || ' ' || v.author_kind || ' ' || v.ai_derived order by s.position, v.version_no)
           from grant_section_versions v join grant_proposal_sections s on s.id = v.section_id),
  array['Narrative 1 draft model true', 'Narrative 2 manual_edit staff true', 'Narrative 3 revert staff true',
        'Narrative 4 manual_edit staff false', 'Narrative 5 manual_edit staff false',
        'Summary 1 manual_edit staff false', 'Summary 2 manual_edit staff false', 'Summary 3 manual_edit staff false', 'Summary 4 revert staff false',
        'Summary 5 revert staff false', 'Other 1 manual_edit staff false'],
  'ai_derived: every model version, and every version whose parent is ai_derived; never one with no parent or a hand-written parent');
-- allowed again for the checks below
update grant_ai_use_rules set superseded_by = pg_temp.rule('allowed'), superseded_at = now(), superseded_note = 'Restored in a test'
  where rule = 'no_substantial_ai' and superseded_at is null;

-- ---------------------------------------------------------------- the plan and the research

update grant_proposals set plan_confirmed_at = null, plan_confirmed_by = null where id = (select px from fx);
set local role service_role;
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'regenerate', (select r2 from rn), (select id from v1), '[]', 0) from fx$$,
  'GR103', null, 'a plan no longer confirmed: GR103');
reset role;
update grant_proposals set plan_confirmed_at = now(), plan_confirmed_by = '44444444-4444-4444-4444-444444444444' where id = (select px from fx);
update grant_writer_inputs set superseded_at = now() where id = (select ix from fx);
set local role service_role;
select throws_ok($$select grant_section_version_save_model(s1, pg_temp.b('m1'), 'regenerate', (select r2 from rn), (select id from v1), '[]', 0) from fx$$,
  'GR101', null, 'research replaced since the job read it: GR101');
reset role;
-- Task 13 fix round 1 (review I2): nothing is restored while newer research waits to be taken
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_version_save(s2, null, 'revert', (select min(id) from grant_section_versions where section_id = s2), '[]') from fx$$,
  'GR101', null, 'a restore while the proposal''s research is replaced: GR101');
reset role;
select is((select count(*) from grant_section_versions where author_kind = 'model'), 1::bigint, 'no refused model save wrote a version');

select * from finish();
rollback;
