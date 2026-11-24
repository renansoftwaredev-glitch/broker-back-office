begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(99);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 6 (spec §5.2, §9; ruling T6-a): the plan's sections and writers. Fixtures (superuser; rolled back): agency 1
-- with O owner, S1 and S2 staff assigned to client F (funding), U staff not assigned; companies X and Y of F, workspace Wx (S1) and Wy
-- (S2); on a fixture grant an application in each (Ax, Ay), each with a fixture input, its refs and a proposal (Px, Py). Agency 2: O2
-- owner of client G. P: signed in, member of no agency (the nearest a partner comes).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'F';
insert into companies (client_id, name)
  select c.id, v.n from clients c join (values ('F', 'X'), ('F', 'Y'), ('G', 'Z')) v (c, n) on v.c = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('X', '44444444-4444-4444-4444-444444444444'), ('Y', '66666666-6666-6666-6666-666666666666')) v (n, u) on v.n = k.name;
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-plan-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/1', 'posted', 'h1');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'drafting' from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o
  where k.name in ('X', 'Y') and o.source_id = 'p4-plan-fixture'; -- only this test's grant: an integration run may leave seeded ones
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a;
select set_config('app.grants_seed', 'off', true);
-- Px's input: an instruction (item:1), two criteria (item:2 placed, item:3 not), a word limit (item:4), a claim, a fact, a second
-- instruction (item:7), a limit for the hand checks (item:8) and a page limit (item:9). Py's input: one instruction (item:90). Task 9
-- (T7-c): the limits are submission items of Px's packet, where the writers read their kind and number.
update grant_writer_inputs i set packet = '{"packet": {"requirements": {"submission": [
    {"id": 4, "value": {"kind": "word_limit", "number": 2500, "unit": "words"}},
    {"id": 8, "value": {"kind": "word_limit", "number": 300, "unit": "Words"}},
    {"id": 9, "value": {"kind": "page_limit", "number": 10, "unit": null}}]}}}'
from grant_workspaces w join companies c on c.id = w.company_id where w.id = i.workspace_id and c.name = 'X';
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select i.client_id, i.workspace_id, i.id, v.k, split_part(v.k, ':', 1), v.t, 'A ref', 'A ref', repeat('b', 64), v.u
  from grant_writer_inputs i join grant_workspaces w on w.id = i.workspace_id join companies c on c.id = w.company_id
  join (values ('X', 'item:1', 'official_requirement', 'fact'), ('X', 'item:2', 'official_requirement', 'fact'),
               ('X', 'item:3', 'official_requirement', 'fact'), ('X', 'item:4', 'official_requirement', 'fact'),
               ('X', 'claim:5', 'historical_pattern', 'basis_only'), ('X', 'fact:6', 'verified_fact', 'fact'),
               ('X', 'item:7', 'official_requirement', 'fact'), ('X', 'item:8', 'official_requirement', 'fact'),
               ('X', 'item:9', 'official_requirement', 'fact'), ('Y', 'item:90', 'official_requirement', 'fact')) v (n, k, t, u) on v.n = c.name;
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
  select client_id, workspace_id, application_id, id, 'fixture' from grant_writer_inputs;

create temp table fx as
select max(p.id) filter (where k.name = 'X') as px, max(p.id) filter (where k.name = 'Y') as py,
       max(p.application_id) filter (where k.name = 'X') as ax, max(p.client_id) as f
from grant_proposals p join grant_workspaces w on w.id = p.workspace_id join companies k on k.id = w.company_id;
grant select on fx to authenticated, service_role;
create temp table sk (name text primary key, j jsonb);
grant select on sk to authenticated, service_role;
insert into sk values
  ('x', '{"sections": [
           {"sectionKey": "project-description", "title": "Project Description", "required": true, "sourceRefKeys": ["item:1"],
            "criterionRefKeys": ["item:2"], "limit": {"kind": "words", "value": 2500, "refKey": "item:4"}, "wordBudget": null},
           {"sectionKey": "budget-justification", "title": "Budget Justification", "required": true, "sourceRefKeys": ["item:7"],
            "criterionRefKeys": [], "limit": null, "wordBudget": null}],
         "unplacedCriteria": ["item:3"], "handChecks": [{"refKey": "item:8", "reason": "second_limit"}], "attachments": ["Letter of support"],
         "budgetNeeded": true}'),
  ('y', '{"sections": [{"sectionKey": "narrative", "title": "Narrative", "required": true, "sourceRefKeys": ["item:90"], "criterionRefKeys": [],
                       "limit": null, "wordBudget": null}], "unplacedCriteria": [], "handChecks": [], "attachments": [], "budgetNeeded": false}'),
  ('empty', '{"sections": [], "unplacedCriteria": [], "handChecks": [], "attachments": [], "budgetNeeded": false}'),
  ('notes', '{"purpose": "Show how the field test answers the merit criterion.", "answers": ["item:2"], "evidence": ["fact:6", "claim:5"],
              "carry": ["claim:5"], "gaps": [{"factKey": "staff_experience"}], "questions": ["Who leads the field test?"]}');
-- Px's skeleton with one key changed
create function pg_temp.sk_with(p_path text[], p_value jsonb) returns jsonb language sql as $$ select jsonb_set(j, p_path, p_value) from sk where name = 'x' $$;
-- a plan's sections as grant_plan_save takes them (read as the caller, through row-level security)
create function pg_temp.sections_of(p bigint) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('id', s.id, 'position', s.position, 'title', s.title, 'required', s.required,
    'sourceRefKeys', to_jsonb(s.source_ref_keys), 'criterionRefKeys', to_jsonb(s.criterion_ref_keys),
    'limit', case when s.limit_kind is null then null else jsonb_build_object('kind', s.limit_kind, 'value', s.limit_value, 'refKey', s.limit_ref_key) end,
    'wordBudget', s.word_budget, 'planNotes', s.plan_notes, 'updatedAt', s.updated_at) order by s.position)
  from public.grant_proposal_sections s where s.proposal_id = p
$$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.sk_with(text[], jsonb), pg_temp.sections_of(bigint), pg_temp.as_user(text) to authenticated, service_role;
-- delta review M3: p_sql run and rolled back: 'none' when it passes, else its SQLSTATE and hint (nothing it writes is kept)
create function pg_temp.dry(p_sql text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  raise exception 'dry run' using errcode = 'P0001', hint = 'dry_run';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return case when v_hint = 'dry_run' then 'none' else sqlstate || ' ' || coalesce(nullif(v_hint, ''), 'no hint') end;
end $$;
grant execute on function pg_temp.dry(text) to authenticated, service_role;

-- ---------------------------------------------------------------- the table and its functions

select has_table('public', 'grant_proposal_sections', 'grant_proposal_sections exists');
select is((select relrowsecurity from pg_class where oid = 'public.grant_proposal_sections'::regclass), true, 'row-level security is on');
select is(array(select grantee || ':' || privilege_type from information_schema.role_table_grants
                where table_schema = 'public' and table_name = 'grant_proposal_sections' and grantee in ('anon', 'authenticated', 'service_role')
                order by 1), array['authenticated:SELECT', 'service_role:SELECT'], 'members and the service role may only select');
select is(has_function_privilege('authenticated', 'public.grant_plan_notes_save(bigint, jsonb, bigint)', 'execute')
          or has_function_privilege('anon', 'public.grant_plan_notes_save(bigint, jsonb, bigint)', 'execute'), false,
  'grant_plan_notes_save is not executable by members or anonymous');
select is(has_function_privilege('service_role', 'public.grant_plan_notes_save(bigint, jsonb, bigint)', 'execute'), true,
  'the service role executes grant_plan_notes_save');
select is(array[has_function_privilege('authenticated', 'public.grant_plan_build(bigint, jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_plan_save(bigint, jsonb, jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_plan_confirm(bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_plan_notes_request(bigint, bigint[])', 'execute'),
                has_function_privilege('anon', 'public.grant_plan_build(bigint, jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_plan_notes_request(bigint, bigint[])', 'execute'),
                has_function_privilege('service_role', 'public.grant_plan_build(bigint, jsonb)', 'execute')],
  array[true, true, true, true, false, false, false], 'members execute the four plan writers; anonymous and the service role do not');
-- fix wave FW-e (security review L1): the five member writers are the members' only
select is(array[has_function_privilege('service_role', 'public.grant_writing_start(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_plan_build(bigint, jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_plan_save(bigint, jsonb, jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_plan_confirm(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_plan_notes_request(bigint, bigint[])', 'execute')],
  array[false, false, false, false, false], 'the service role executes none of the five member writers (FW-e S-Low L1)');

-- ---------------------------------------------------------------- build

set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_plan_build(px, (select j from sk where name = 'x')) from fx$$, '42501', null, 'unassigned staff cannot build: 42501');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_plan_build(px, (select j from sk where name = 'x')) from fx$$, '42501', null, 'staff on another workspace cannot: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_build(px, pg_temp.sk_with('{sections,0,sourceRefKeys}', '["item:90"]')) from fx$$, 'GR117',
  'This source is not part of the research this text was written from.', 'a source that is a ref of another input: GR117');
select throws_ok($$select grant_plan_build(px, pg_temp.sk_with('{sections,0,criterionRefKeys}', '["item:2", "item:999"]')) from fx$$, 'GR117', null,
  'a criterion that is no ref: GR117');
select throws_ok($$select grant_plan_build(px, pg_temp.sk_with('{sections,0,limit,refKey}', '"item:90"')) from fx$$, 'GR117', null,
  'a limit from another input: GR117');
select throws_ok($$select grant_plan_build(px, pg_temp.sk_with('{unplacedCriteria}', '["item:90"]')) from fx$$, 'GR117', null,
  'an unplaced criterion from another input: GR117');
select throws_ok($$select grant_plan_build(px, pg_temp.sk_with('{sections,0,limit,value}', '2.5')) from fx$$, '22023', null,
  'a limit value its submission item does not state: 22023 (T7-c)');
select throws_ok($$select grant_plan_build(px, pg_temp.sk_with('{sections,0,limit}', '{"refKey": "item:1"}')) from fx$$, '22023',
  'This limit is not one the funder''s documents state.', 'a limit naming an item that states no word or page limit: 22023 (T7-c)');
select throws_ok($$select grant_plan_build(px, pg_temp.sk_with('{sections,0,title}', '"Call 123-45-6789"')) from fx$$, 'CR020', null,
  'a title holding an ID number: CR020');
select throws_ok($$select grant_plan_build(px, pg_temp.sk_with('{sections,0,title}', '"Guaranteed results"')) from fx$$, 'GR044', null,
  'a title with a promise word: GR044 (T6-M9)');
reset role;
select is((select count(*) from grant_proposal_sections), 0::bigint, 'no refused build wrote a section');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_plan_build(px, (select j from sk where name = 'x')) from fx$$, 'assigned staff build the plan');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select lives_ok($$select grant_plan_build(py, (select j from sk where name = 'y')) from fx$$, 'and on their own workspace');
reset role;
select is((select array_agg(array[s.position::text, s.section_key, s.title, array_to_string(s.source_ref_keys, ','), array_to_string(s.criterion_ref_keys, ',')]
                            order by s.position)
           from grant_proposal_sections s where s.proposal_id = (select px from fx)),
  array[array['1', 'project-description', 'Project Description', 'item:1', 'item:2'], array['2', 'budget-justification', 'Budget Justification', 'item:7', '']],
  'the sections in the skeleton''s order, with their sources and criteria');
select is((select array[s.limit_kind, s.limit_value::text, s.limit_ref_key] from grant_proposal_sections s
           where s.proposal_id = (select px from fx) and s.position = 1), array['words', '2500', 'item:4'], 'with the limit');
select is((select array[p.plan_unplaced, p.plan_hand_checks] from grant_proposals p where p.id = (select px from fx)),
  array['[{"note": null, "refKey": "item:3"}]', '[{"reason": "second_limit", "refKey": "item:8"}]']::jsonb[],
  'the unplaced criteria and the hand checks go on the proposal');
select is((select count(*) from audit_log where action = 'grant_plan.build' and object_id = (select px from fx)::text), 1::bigint, 'one audit row');
-- Task 26b fix round 1 (ruling T26b-c): a rule the research stored no typed value for is a hand check of its own reason
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_plan_build(px, pg_temp.sk_with('{handChecks}', '[{"refKey": "item:8", "reason": "second_limit"}, {"refKey": "item:7", "reason": "no_typed_value"}]'))
                  from fx$$, 'T26b-c: a hand check for a rule with no typed value is taken');
reset role;
select is((select p.plan_hand_checks from grant_proposals p where p.id = (select px from fx)),
  '[{"reason": "second_limit", "refKey": "item:8"}, {"reason": "no_typed_value", "refKey": "item:7"}]'::jsonb, 'T26b-c: and stored with its reason');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_plan_build(px, (select j from sk where name = 'x')) from fx; -- the plan as built above, for the cases below
reset role;
create temp table ysec as select id from grant_proposal_sections where proposal_id = (select py from fx); -- Py's section, for the save below
grant select on ysec to authenticated;

-- ---------------------------------------------------------------- who reads (the five-role read test)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*) from grant_proposal_sections), 3::bigint, 'an owner reads every section of the agency');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array_agg(distinct proposal_id) from grant_proposal_sections), array[(select px from fx)], 'staff on the workspace read its plan only');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_proposal_sections where proposal_id = (select px from fx)), 0::bigint,
  'staff on another workspace of the client read none of it');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_proposal_sections), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_proposal_sections), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*) from grant_proposal_sections), 0::bigint, 'a session in no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_proposal_sections$$, '42501', null, 'anonymous reads none');
reset role;

-- ---------------------------------------------------------------- confirm and save

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_confirm(px) from fx$$, '22023', null, 'confirm while an unplaced criterion has no note: 22023');
select throws_ok($$select grant_plan_save(px, pg_temp.sections_of(px), '[{"refKey": "item:3", "note": "short"}]') from fx$$, '22023', null,
  'a note under 10 characters: 22023');
select throws_ok($$select grant_plan_save(px, pg_temp.sections_of(px), '[{"refKey": "item:2", "note": "Answered across the sections."}]') from fx$$,
  '22023', null, 'a note for a criterion that is not unplaced: 22023');
select lives_ok($$select grant_plan_save(px, pg_temp.sections_of(px), '[{"refKey": "item:3", "note": "Answered across the sections."}]') from fx$$,
  'staff mark the criterion answered across sections');
-- delta review M3: the confirmation asks the SQL twin now; a fixture input is current while nothing supersedes it, so it passes as before
select is(pg_temp.dry('select grant_plan_confirm(px) from fx'), 'none', 'delta M3: on fixture research the confirmation passes as before');
select lives_ok($$select grant_plan_confirm(px) from fx$$, 'then confirm the plan');
reset role;
select is((select array[(p.plan_confirmed_by)::text, (p.plan_hash ~ '^[0-9a-f]{64}$')::text] from grant_proposals p where p.id = (select px from fx)),
  array['44444444-4444-4444-4444-444444444444', 'true'], 'the confirmation records who and the plan''s hash');
select is((select count(*) from audit_log where action = 'grant_plan.confirm' and object_id = (select px from fx)::text), 1::bigint, 'confirm is audited');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_plan_save(px, jsonb_set(pg_temp.sections_of(px), '{0,planNotes}', (select j from sk where name = 'notes'))) from fx$$,
  'staff save notes on a section');
reset role;
select is((select array[(p.plan_confirmed_at is not null)::text, (s.plan_notes = (select j from sk where name = 'notes'))::text]
           from grant_proposals p join grant_proposal_sections s on s.proposal_id = p.id and s.position = 1 where p.id = (select px from fx)),
  array['true', 'true'], 'editing notes keeps the confirmation');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_save(px, jsonb_set(pg_temp.sections_of(px), '{0,sourceRefKeys}', '["item:90"]')) from fx$$, 'GR117', null,
  'save refuses a source that is a ref of another input: GR117');
select throws_ok($$select grant_plan_save(px, jsonb_set(pg_temp.sections_of(px), '{0,planNotes,evidence}', '["fact:999"]')) from fx$$, 'GR117', null,
  'save refuses a note citing no ref: GR117');
select throws_ok($$select grant_plan_save(px, jsonb_set(pg_temp.sections_of(px), '{0,planNotes,gaps}', '[{"factKey": "a", "other": "b"}]')) from fx$$,
  '22023', null, 'a gap naming two needs: 22023');
select throws_ok($$select grant_plan_save(px, jsonb_set(pg_temp.sections_of(px), '{0,id}', (select to_jsonb(min(id)) from ysec))) from fx$$, '22023',
  'A section in this list is not part of this plan.', 'a section of another plan: 22023');
select throws_ok($$select grant_plan_save(px, jsonb_set(pg_temp.sections_of(px), '{0,title}', '"A winning application"')) from fx$$, 'GR044', null,
  'save refuses a title with an award-as-application phrase: GR044 (T6-M9)');
select throws_ok($$select grant_plan_save(px, jsonb_set(pg_temp.sections_of(px), '{0,planNotes,purpose}', '"Show our odds."')) from fx$$, 'GR044', null,
  'and notes with an odds word: GR044');
select throws_ok($$select grant_plan_save(px, '[]', '[{"refKey": "item:3", "note": "Drafted with ChatGPT for every section."}]') from fx$$, 'GR044', null,
  'and an unplaced note naming an AI tool: GR044');
select throws_ok($$select grant_plan_save(px, jsonb_set(pg_temp.sections_of(px), '{0,limit,value}', '2000')) from fx$$, '22023',
  'This limit is not one the funder''s documents state.', 'a limit whose number the caller changed: 22023 (T7-c)');
select lives_ok($$select grant_plan_save(px, jsonb_set(pg_temp.sections_of(px), '{0,limit}', '{"refKey": "item:9"}')) from fx$$,
  'staff change a limit by naming another submission item');
reset role;
select is((select array[(p.plan_confirmed_at is null)::text, (p.plan_hash is null)::text, s.limit_kind, s.limit_value::text, s.limit_ref_key]
           from grant_proposals p join grant_proposal_sections s on s.proposal_id = p.id and s.position = 1 where p.id = (select px from fx)),
  array['true', 'true', 'pages', '10', 'item:9'], 'the item''s kind and number are stored, and the confirmed plan''s limit edit clears the confirmation');

-- ---------------------------------------------------------------- notes

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_notes_request(px, array[(select min(id) from grant_proposal_sections where proposal_id = px)] || array[-1::bigint]) from fx$$,
  '22023', null, 'a request naming a section of no plan: 22023');
select is((select grant_plan_notes_request(px, array(select id from grant_proposal_sections where proposal_id = px)) from fx), 2,
  'staff ask for notes on both sections');
reset role;
select is((select array_agg(j.payload order by (j.payload ->> 'sectionId')::bigint) from grant_jobs j where j.kind = 'write_outline'),
  (select array_agg(jsonb_build_object('proposalId', s.proposal_id, 'sectionId', s.id) order by s.id) from grant_proposal_sections s
   where s.proposal_id = (select px from fx)), 'one write_outline job for each section, ids only');
select is((select count(*) from grant_proposal_sections s where s.proposal_id = (select px from fx)
           and s.notes_requested_by = '44444444-4444-4444-4444-444444444444' and s.notes_requested_at is not null), 2::bigint,
  'each section is marked asked for by the requester');
select is((select count(*) from audit_log where action = 'grant_plan.notes_request' and object_id = (select px from fx)::text), 1::bigint,
  'the request is audited');

-- the job's end, as the service role: one run for each section, then the notes or the end without them
set local role service_role;
select throws_ok($$select grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', (select workspace_id from grant_proposals where id = py),
                    'section_id', (select min(id) from grant_proposal_sections where proposal_id = px), 'workflow', 'plan', 'outcome', 'ok')) from fx$$,
  '23503', null, 'a run cannot name a section of another workspace');
select throws_ok($$select grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', (select workspace_id from grant_proposals where id = py),
                    'proposal_id', px, 'workflow', 'plan', 'outcome', 'ok')) from fx$$,
  '23503', null, 'a run cannot name a proposal of another workspace (T6-c)');
create temp table runs as
  select s.id as section_id, s.position, grant_writing_run_add(jsonb_build_object('client_id', s.client_id, 'workspace_id', s.workspace_id,
           'proposal_id', s.proposal_id, 'section_id', s.id, 'workflow', 'plan', 'outcome', case when s.position = 1 then 'ok' else 'refused' end)) as run_id
  from grant_proposal_sections s where s.proposal_id = (select px from fx);
select throws_ok($$select grant_plan_notes_save(section_id, (select j from sk where name = 'notes'), run_id) from runs where position = 2$$, '22023', null,
  'notes from a refused run: 22023');
select throws_ok($$select grant_plan_notes_save(section_id, jsonb_set((select j from sk where name = 'notes'), '{carry}', '["claim:999"]'), run_id)
                   from runs where position = 1$$, 'GR117', null, 'notes citing no ref of the input: GR117');
-- delta review M3: the notes' save asks the SQL twin now; on a fixture input it passes as before
select is(pg_temp.dry($q$select grant_plan_notes_save(section_id, (select j from sk where name = 'notes'), run_id) from runs where position = 1$q$), 'none',
  'delta M3: on fixture research the notes'' save passes as before');
select lives_ok($$select grant_plan_notes_save(section_id, (select j from sk where name = 'notes'), run_id) from runs where position = 1$$,
  'the ok run''s notes are saved');
reset role;
select is((select count(*) from notifications where engine_key like 'grant_plan_notes:%'), 0::bigint, 'nobody is told while a section is still asked for');
set local role service_role;
select lives_ok($$select grant_plan_notes_save(section_id, null, run_id) from runs where position = 2$$, 'the refused run ends its request without notes');
reset role;
select is((select array_agg(array[s.notes_requested_at is null, s.plan_notes is not null, s.notes_error is not distinct from 'refused'] order by s.position)
           from grant_proposal_sections s where s.proposal_id = (select px from fx)),
  array[array[true, true, false], array[true, false, true]], 'both requests are over: notes on the first, refused on the second');
select is((select array_agg(array[n.user_id::text, n.text, n.link]) from notifications n where n.engine_key like 'grant_plan_notes:%'),
  array[array['44444444-4444-4444-4444-444444444444', 'Some plan notes for TEST DATA: A grant could not be written. Open the plan to try again, or write them by hand.',
              '/clients/' || (select f from fx) || '/grants/applications/' || (select ax from fx) || '/writing/plan']],
  'the requester is told once, when the last section ends, with a link to the Plan page');

-- Task 7 fix round 1 (ruling T7-a): saves are partial and checked. The notes the job saved after the page was read survive an
-- unplaced-notes save and a placement save; a notes save from a page read before the row changed is refused (40001); applying a funder's
-- limit to a section takes it off the hand checks (I2), and taking it off the section puts it back.
create function pg_temp.notes_of(p bigint, p_position int, p_age interval) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('id', s.id, 'planNotes', jsonb_set(s.plan_notes, '{purpose}', '"Written by hand."'),
                                              'updatedAt', s.updated_at - p_age))
  from public.grant_proposal_sections s where s.proposal_id = p and s.position = p_position
$$;
grant execute on function pg_temp.notes_of(bigint, int, interval) to authenticated;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_plan_save(px, '[]', '[{"refKey": "item:3", "note": "Answered by every section together."}]') from fx$$,
  'an unplaced-notes save names no section');
reset role;
select is((select array[(s.plan_notes = (select j from sk where name = 'notes'))::text, p.plan_unplaced -> 0 ->> 'note']
           from grant_proposals p join grant_proposal_sections s on s.proposal_id = p.id and s.position = 1 where p.id = (select px from fx)),
  array['true', 'Answered by every section together.'], 'it keeps the notes the job saved and writes the unplaced note');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_plan_save(px, jsonb_build_array(jsonb_build_object('id', s.id, 'criterionRefKeys', '["item:3"]'::jsonb)))
                  from fx, grant_proposal_sections s where s.proposal_id = px and s.position = 2$$, 'a placement save names only the criteria');
reset role;
select is((select array_agg(array[s.title, to_jsonb(s.criterion_ref_keys)::text, (s.plan_notes is not null)::text] order by s.position)
           from grant_proposal_sections s where s.proposal_id = (select px from fx)),
  array[array['Project Description', '["item:2"]', 'true'], array['Budget Justification', '["item:3"]', 'false']],
  'only the criteria change: titles and notes stay as stored');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_save(px, pg_temp.notes_of(px, 1, interval '1 minute')) from fx$$, '40001',
  'These notes changed while you were editing. Open the plan again.', 'notes from a page read before the row changed: 40001');
reset role;
select is((select s.plan_notes from grant_proposal_sections s where s.proposal_id = (select px from fx) and s.position = 1),
  (select j from sk where name = 'notes'), 'the stored notes stay');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_save(px, pg_temp.notes_of(px, 1, interval '0') #- '{0,updatedAt}') from fx$$, '22023',
  'This plan is not in the expected form.', 'notes without the row''s updated_at: 22023');
select lives_ok($$select grant_plan_save(px, pg_temp.notes_of(px, 1, interval '0')) from fx$$, 'notes from a page read after the last change are saved');
reset role;
select is((select s.plan_notes ->> 'purpose' from grant_proposal_sections s where s.proposal_id = (select px from fx) and s.position = 1),
  'Written by hand.', 'the hand notes are stored');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_plan_save(px, jsonb_build_array(jsonb_build_object('id', s.id, 'limit', '{"kind": "words", "value": 300, "refKey": "item:8"}'::jsonb)))
                  from fx, grant_proposal_sections s where s.proposal_id = px and s.position = 2$$, 'staff apply the hand-checked limit to a section');
reset role;
select is((select array[p.plan_hand_checks::text, s.limit_value::text] from grant_proposals p
           join grant_proposal_sections s on s.proposal_id = p.id and s.position = 2 where p.id = (select px from fx)),
  array['[{"reason": "not_applied", "refKey": "item:4"}]', '300'],
  'an applied limit is no longer checked by hand (item:4, which the limit change above took off its section, still is)');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_plan_save(px, jsonb_build_array(jsonb_build_object('id', s.id, 'limit', null)))
                  from fx, grant_proposal_sections s where s.proposal_id = px and s.position = 2$$, 'staff take the limit off the section');
reset role;
select is((select p.plan_hand_checks from grant_proposals p where p.id = (select px from fx)),
  '[{"refKey": "item:4", "reason": "not_applied"}, {"refKey": "item:8", "reason": "not_applied"}]'::jsonb,
  'a limit no section applies is checked by hand again');

-- a section with text keeps the plan; without, a rebuild drops the sections and their runs keep their cost (Task 9: a real version, as
-- current_version_id now has its key)
with v as (
  insert into grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count,
                                      ai_derived)
  select s.client_id, s.workspace_id, s.id, 1, p.input_id, 'manual_edit', 'staff', '{"paragraphs": []}', repeat('c', 64), 0, 0, false
  from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id where p.id = (select px from fx) and s.position = 2
  returning id, section_id)
update grant_proposal_sections s set current_version_id = v.id from v where s.id = v.section_id;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_build(px, (select j from sk where name = 'x')) from fx$$, '22023', null,
  'a plan with a written section cannot be built again: 22023');
reset role;
update grant_proposal_sections set current_version_id = null where proposal_id = (select px from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_plan_build(px, (select j from sk where name = 'x')) from fx$$, 'a plan with no text is built again');
reset role;
select is((select array_agg(r.section_id is null) from grant_writing_runs r where r.id in (select run_id from runs)), array[true, true],
  'the old sections go; their runs stay with no section');

-- fix round 1 (I1): a write_outline job that ends failed ends its section's open request, and the requester is told once
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select grant_plan_notes_request(px, array(select id from grant_proposal_sections where proposal_id = px)) from fx), 2,
  'staff ask for notes on the rebuilt plan');
reset role;
update grant_jobs set status = 'failed', last_error_code = 'lock_expired', locked_until = null
where kind = 'write_outline' and status = 'queued'; -- as grant_jobs_claim fails a job whose lock ran out on its last try
select is((select array_agg(array[s.notes_requested_at is null, s.notes_error is not distinct from 'failed']) from grant_proposal_sections s
           where s.proposal_id = (select px from fx)),
  array[array[true, true], array[true, true]], 'each failed job ends its section''s request as failed');
select is((select array[n.text, n.repeats::text] from notifications n where n.engine_key like 'grant_plan_notes:%'),
  array['Some plan notes for TEST DATA: A grant could not be written. Open the plan to try again, or write them by hand.', '2'],
  'the requester is told once more, when the last of the two ends');

-- a skeleton with no section: an empty plan that cannot be confirmed
set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select lives_ok($$select grant_plan_build(py, (select j from sk where name = 'empty')) from fx$$, 'a skeleton with no section builds an empty plan');
select throws_ok($$select grant_plan_confirm(py) from fx$$, 'GR118', 'The funder''s documents we read list no application questions or criteria.',
  'confirm with no sourced section: GR118');
reset role;

-- T6-d: the plan changes only at drafting, and never for an application prepared outside the platform
update grant_applications set stage = 'internal_review' where id = (select ax from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_build(px, (select j from sk where name = 'x')) from fx$$, '22023',
  'The plan can be changed only while the application is at drafting.', 'build off drafting: 22023');
select throws_ok($$select grant_plan_save(px, pg_temp.sections_of(px)) from fx$$, '22023',
  'The plan can be changed only while the application is at drafting.', 'save off drafting: 22023');
select throws_ok($$select grant_plan_confirm(px) from fx$$, '22023',
  'The plan can be changed only while the application is at drafting.', 'confirm off drafting: 22023');
select throws_ok($$select grant_plan_notes_request(px, array(select id from grant_proposal_sections where proposal_id = px)) from fx$$, '22023',
  'The plan can be changed only while the application is at drafting.', 'a notes request off drafting: 22023');
reset role;
-- fix wave FW-e M8: a notes job that ends after the application left drafting saves no notes
update grant_proposal_sections set plan_notes = null where proposal_id = (select px from fx) and position = 1;
set local role service_role;
create temp table late as
  select s.id as section_id, grant_writing_run_add(jsonb_build_object('client_id', s.client_id, 'workspace_id', s.workspace_id, 'proposal_id', s.proposal_id,
           'section_id', s.id, 'workflow', 'plan', 'outcome', 'ok')) as run_id
  from grant_proposal_sections s where s.proposal_id = (select px from fx) and s.position = 1;
select lives_ok($$select grant_plan_notes_save(section_id, (select j from sk where name = 'notes'), run_id) from late$$,
  'a notes job ending off drafting is taken without an error');
reset role;
select is((select array[(s.plan_notes is null)::text, s.notes_error] from grant_proposal_sections s where s.proposal_id = (select px from fx) and s.position = 1),
  array['true', 'not_saved'], 'and saves no notes: the request ends not saved (FW-e M8)');
-- sync S2: Phase 3 (20261124100102) made grant_applications_opportunity_id_fkey deferred, so the fixture's inserts leave checks pending and
-- the table cannot be altered until they run; they run here, and the key is deferred again after the column is added
-- FW-f fix round 1: emptying the agencies above also deletes any application already on the database (WL2's, on a stack it ran on),
-- which leaves the deferred retention key's check pending on grant_applications too; both run here, and both are deferred again
set constraints public.grant_applications_opportunity_id_fkey, public.grant_retention_assignments_application_fkey immediate;
alter table grant_applications add column prep_track text; -- Phase 5's column, added here for the test only (rolled back)
set constraints public.grant_applications_opportunity_id_fkey, public.grant_retention_assignments_application_fkey deferred;
update grant_applications set stage = 'drafting', prep_track = 'outside' where id = (select ax from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_build(px, (select j from sk where name = 'x')) from fx$$, '22023',
  'This application is prepared outside the platform.', 'build refuses an outside application');
select throws_ok($$select grant_plan_save(px, pg_temp.sections_of(px)) from fx$$, '22023',
  'This application is prepared outside the platform.', 'save refuses it');
select throws_ok($$select grant_plan_confirm(px) from fx$$, '22023',
  'This application is prepared outside the platform.', 'confirm refuses it');
select throws_ok($$select grant_plan_notes_request(px, array(select id from grant_proposal_sections where proposal_id = px)) from fx$$, '22023',
  'This application is prepared outside the platform.', 'a notes request refuses it');
reset role;

select * from finish();
rollback;
