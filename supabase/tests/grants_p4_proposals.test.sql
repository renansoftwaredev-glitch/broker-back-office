begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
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

-- Grant writer Phase 4 Task 4 (spec §5.2, §16.1): proposals, grant_writing_start, grant_writing_stage_move. Fixtures (superuser; rolled
-- back): agency 1 with O owner, S1 and S2 staff assigned to client F (funding), U staff not assigned; companies X and Y of F, workspace Wx
-- (S1) and Wy (S2). Applications, all at strategy_approval unless said: Ax (Wx, fixture grant, fixture input), Ay (Wy, fixture grant,
-- fixture input), Al (Wx, live grant, one live input that is superseded), Ae (Wy, live grant, no input), Ap (Wy, live grant, live input,
-- stage strategy_in_progress). Agency 2: O2 owner of client G. P: signed in, member of no agency (the nearest a partner comes).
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
  values ('grants_gov', 'p4-prop-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/1', 'posted', 'h1'),
         ('grants_gov', 'p4-prop-live', 'live', 'A live grant', 'https://grants.gov/search-results-detail/2', 'posted', 'h2');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'strategy_approval' from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o
  where k.name in ('X', 'Y') and o.source_id = 'p4-prop-fixture' or k.name in ('X', 'Y') and o.source_id = 'p4-prop-live';
-- Ap needs a third grant of Wy
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-prop-live2', 'live', 'A second live grant', 'https://grants.gov/search-results-detail/3', 'posted', 'h3');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'strategy_in_progress' from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o
  where k.name = 'Y' and o.source_id = 'p4-prop-live2';

create temp table fx as
select max(a.id) filter (where k.name = 'X' and o.source_id = 'p4-prop-fixture') as ax,
       max(a.id) filter (where k.name = 'Y' and o.source_id = 'p4-prop-fixture') as ay,
       max(a.id) filter (where k.name = 'X' and o.source_id = 'p4-prop-live') as al,
       max(a.id) filter (where k.name = 'Y' and o.source_id = 'p4-prop-live') as ae,
       max(a.id) filter (where k.name = 'Y' and o.source_id = 'p4-prop-live2') as ap
from grant_applications a join grant_workspaces w on w.id = a.workspace_id join companies k on k.id = w.company_id
  join grant_opportunities o on o.id = a.opportunity_id;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- the inputs (superuser: the table has no write grant for anyone else)
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', case when o.data_origin = 'fixture' then 'fixture' else 'phase3' end, o.data_origin,
         '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
  where a.id in ((select ax from fx), (select ay from fx), (select al from fx), (select ap from fx));
update grant_writer_inputs set superseded_at = now() where application_id = (select al from fx); -- superseded and not replaced
select set_config('app.grants_seed', 'off', true);

-- ---------------------------------------------------------------- the table and its functions

select has_table('public', 'grant_proposals', 'grant_proposals exists');
select is((select relrowsecurity from pg_class where oid = 'public.grant_proposals'::regclass), true, 'row-level security is on');
select is(array(select privilege_type::text from information_schema.role_table_grants
                where table_schema = 'public' and table_name = 'grant_proposals' and grantee = 'authenticated'), array['SELECT'],
  'members may only select');
select is(array(select privilege_type::text from information_schema.role_table_grants
                where table_schema = 'public' and table_name = 'grant_proposals' and grantee = 'service_role'), array['SELECT'],
  'the service role may only select');
select is(has_function_privilege('anon', 'public.grant_writing_start(bigint)', 'execute')
          or has_function_privilege('anon', 'public.grant_writing_stage_move(bigint, text, text, bigint)', 'execute'), false, 'anonymous executes neither function');
select is(has_function_privilege('authenticated', 'public.grant_writing_start(bigint)', 'execute')
          and has_function_privilege('authenticated', 'public.grant_writing_stage_move(bigint, text, text, bigint)', 'execute'), true,
  'members execute both');

-- ---------------------------------------------------------------- who may start

set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_writing_start(ax) from fx$$, '42501', null, 'unassigned staff: 42501');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_writing_start(ax) from fx$$, '42501', null, 'staff on another workspace of the client: 42501');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_writing_start(ax) from fx$$, '42501', null, 'a member of another agency: 42501');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_writing_start(ax) from fx$$, '42501', null, 'a session in no agency (a partner): 42501');
reset role;
set local role anon;
select throws_ok($$select grant_writing_start(ax) from fx$$, '42501', null, 'anonymous: 42501');
reset role;
select is((select count(*) from grant_proposals), 0::bigint, 'no refusal wrote a proposal');

-- ---------------------------------------------------------------- start refused

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_writing_start(al) from fx$$, 'GR100', 'The research for this application is not ready for writing.',
  'an input that is only superseded: GR100');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_writing_start(ae) from fx$$, 'GR100', null, 'no input: GR100');
select throws_ok($$select grant_writing_start(ap) from fx$$, 'GR100', null, 'a current input at strategy_in_progress: GR100');
select throws_ok($$select grant_writing_start(-1)$$, '42501', null, 'an application that does not exist: 42501');
reset role;
select is(array[(select count(*) from grant_proposals), (select count(*) from grant_application_events)], array[0, 0]::bigint[],
  'the refused starts wrote no proposal and no event');

-- ---------------------------------------------------------------- start

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'ax', grant_writing_start(ax) from fx$$, 'assigned staff start the writing');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$insert into ids select 'ay', grant_writing_start(ay) from fx$$, 'an owner starts it on any workspace');
reset role;
select is((select a.stage from grant_applications a where a.id = (select ax from fx)), 'drafting', 'the application is at drafting');
select is((select array[p.application_id, p.input_id, p.client_id, p.workspace_id]::text[] from grant_proposals p where p.id = (select id from ids where name = 'ax')),
  (select array[a.id, i.id, a.client_id, a.workspace_id]::text[] from grant_applications a join grant_writer_inputs i on i.application_id = a.id
   where a.id = (select ax from fx)), 'the proposal belongs to the application and names its current input');
select is((select p.data_origin from grant_proposals p where p.id = (select id from ids where name = 'ax')), 'fixture', 'it copies the input''s data origin');
select is((select p.created_by::text from grant_proposals p where p.id = (select id from ids where name = 'ax')),
  '44444444-4444-4444-4444-444444444444', 'and records who started it');
select is((select array[count(*)::text, min(from_stage), min(to_stage), min(actor::text)] from grant_application_events
           where application_id = (select ax from fx) and to_stage = 'drafting'),
  array['1', 'strategy_approval', 'drafting', '44444444-4444-4444-4444-444444444444'], 'one event, strategy_approval to drafting');
select is((select array[count(*)::text, min(text), min(link)] from notifications n where n.user_id = '44444444-4444-4444-4444-444444444444'
           and n.engine_key like 'grant_writing_start:%'),
  array['1', 'Writing started for TEST DATA: A grant.', '/clients/' || (select client_id from grant_applications where id = (select ax from fx))
    || '/grants/applications/' || (select ax from fx) || '/writing'], 'the workspace''s staff are told, with a link to the writing page');
select is((select count(*) from audit_log where action = 'grant_writing.start' and object_id = (select id from ids where name = 'ax')::text), 1::bigint,
  'one audit row');

-- idempotent
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select grant_writing_start(ax) from fx), (select id from ids where name = 'ax'), 'a second start returns the same proposal');
reset role;
select is(array[(select count(*) from grant_proposals where application_id = (select ax from fx)),
                (select count(*) from grant_application_events where application_id = (select ax from fx) and to_stage = 'drafting'),
                (select count(*) from audit_log where action = 'grant_writing.start' and object_id = (select id from ids where name = 'ax')::text)],
  array[1, 1, 1]::bigint[], 'and writes no second proposal, event or audit row');
select throws_ok($$insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
                   select client_id, workspace_id, application_id, input_id, data_origin from grant_proposals where application_id = (select ax from fx)$$,
  '23505', null, 'one proposal per application');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$update grant_proposals set data_origin = 'live' where id = (select id from ids where name = 'ax')$$, '42501', null,
  'a member never changes a proposal');
reset role;

-- ---------------------------------------------------------------- who reads (the five-role read test)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*) from grant_proposals), 2::bigint, 'an owner reads both proposals');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array_agg(application_id) from grant_proposals), array[(select ax from fx)], 'staff on the workspace read its proposal only');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_proposals where application_id = (select ax from fx)), 0::bigint, 'staff on another workspace of the client read none of it');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_proposals), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_proposals), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*) from grant_proposals), 0::bigint, 'a session in no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_proposals$$, '42501', null, 'anonymous reads none');
reset role;

-- ---------------------------------------------------------------- the platform track (Phase 5's column does not exist here)

select is((select to_jsonb(a) ->> 'prep_track' from grant_applications a where a.id = (select ax from fx)), null, 'prep_track reads as null on this branch');
-- sync S2: Phase 3 (20261115002330) made grant_applications_opportunity_id_fkey deferred, so the fixture's inserts leave checks pending and
-- the table cannot be altered until they run; they run here, and the key is deferred again after the column is added
-- FW-f fix round 1: emptying the agencies above also deletes any application already on the database (WL2's, on a stack it ran on),
-- which leaves the deferred retention key's check pending on grant_applications too; both run here, and both are deferred again
set constraints public.grant_applications_opportunity_id_fkey, public.grant_retention_assignments_application_fkey immediate;
alter table grant_applications add column prep_track text; -- Phase 5's column, added here for the test only (rolled back)
set constraints public.grant_applications_opportunity_id_fkey, public.grant_retention_assignments_application_fkey deferred;
update grant_applications set stage = 'strategy_approval', prep_track = 'outside' where id = (select ap from fx);
update grant_applications set prep_track = 'outside' where id = (select ax from fx);
set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_writing_start(ap) from fx$$, '22023', 'This application is prepared outside the platform.', 'start refuses an outside application');
reset role;
update grant_applications set stage = 'internal_review' where id = (select ax from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_writing_stage_move(ax, 'drafting', 'Needs another pass') from fx$$, '22023', 'This application is prepared outside the platform.',
  'the move refuses an outside application');
reset role;
update grant_applications set prep_track = null where id = (select ax from fx);

-- ---------------------------------------------------------------- the stage move (the way back only)

set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_writing_stage_move(ax, 'drafting', 'Needs another pass') from fx$$, '42501', null, 'unassigned staff: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_writing_stage_move(ax, 'strategy_approval', 'Needs another pass') from fx$$, '22023', null, 'strategy_approval is refused as a target');
select throws_ok($$select grant_writing_stage_move(ax, 'submitted', 'Needs another pass') from fx$$, '22023', null, 'submitted is refused as a target');
select throws_ok($$select grant_writing_stage_move(ax, 'ready_to_submit', 'Needs another pass') from fx$$, '22023', null, 'ready_to_submit too');
select throws_ok($$select grant_writing_stage_move(ax, 'client_review', 'Needs another pass') from fx$$, 'GR113', null,
  'the release is an owner''s or admin''s (Task 23: grants_p4_approvals.test.sql tests every move)');
select throws_ok($$select grant_writing_stage_move(ax, 'drafting', 'Too short') from fx$$, '22023', null, 'a note under 10 characters is refused');
select throws_ok($$select grant_writing_stage_move(al, 'drafting', 'Needs another pass') from fx$$, '22023', null, 'a move from strategy_approval is refused');
select lives_ok($$select grant_writing_stage_move(ax, 'drafting', 'Needs another pass') from fx$$, 'internal_review back to drafting with a note');
reset role;
select is((select a.stage from grant_applications a where a.id = (select ax from fx)), 'drafting', 'the application is at drafting again');
select is((select count(*) from grant_application_events where application_id = (select ax from fx) and from_stage = 'internal_review' and note = 'Needs another pass'),
  1::bigint, 'the move wrote its event');

select * from finish();
rollback;
