begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(33);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the public records and the queue too (agencies' delete takes only their own), under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
  delete from public.grant_jobs;
end $$;

-- Grant platform Phase 5 Task 1 (spec §5.1, §5.8, §5.10; C-1): the lead, the preparation track and the stage guard. Fixtures (superuser;
-- rolled back): agency 1: O owner, A admin, S1 staff (on Wx), S2 staff (on Wy), both staff assigned to client F (funding) with companies
-- Xylo Farms (Wx, contact cX) and Yarrow Mills (Wy, contact cY).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
  (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('33333333-3333-3333-3333-333333333333', 'admin'),
          ('44444444-4444-4444-4444-444444444444', 'staff'), ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u);
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('Xylo Farms'), ('Yarrow Mills')) v (n);
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || left(name, 1) from companies;

create temp table fx as
select (select id from clients where name = 'F') as f,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Yarrow Mills') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.rec(p_id text) returns jsonb language sql stable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', (current_date + 200)::text, 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.', 'attachments', '[]'::jsonb)
$$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select 'g1', id from grant_opportunity_upsert(pg_temp.rec('p1'));
insert into ids select 'g2', id from grant_opportunity_upsert(pg_temp.rec('p2'));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'gf', id from grant_opportunity_upsert(pg_temp.rec('pf') || '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}');
select set_config('app.grants_seed', '', true);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'appX', grant_application_start(pg_temp.id('Wx'), pg_temp.id('g1'));
insert into ids select 'appX2', grant_application_start(pg_temp.id('Wx'), pg_temp.id('g2'));
insert into ids select 'appF', grant_application_start(pg_temp.id('Wx'), pg_temp.id('gf'));
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
insert into ids select 'appY', grant_application_start(pg_temp.id('Wy'), pg_temp.id('g1'));
reset role;

-- ---------------------------------------------------------------- the lead (spec §5.1, GR501)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_application_lead_set(pg_temp.id('appX'), '44444444-4444-4444-4444-444444444444')$$,
  'the owner makes staff assigned to the workspace the lead');
select throws_ok($$select grant_application_lead_set(pg_temp.id('appX'), '66666666-6666-6666-6666-666666666666')$$, 'GR501', null,
  'a person not on the workspace and not an owner or admin cannot lead');
select throws_ok($$select grant_application_lead_set(pg_temp.id('appX'), null)$$, 'GR501', null, 'nor no one');
select throws_ok($$select grant_application_lead_set(999999999, '44444444-4444-4444-4444-444444444444')$$, '42501', null,
  'an application that does not exist');
reset role;
select is((select lead_user_id from grant_applications where id = pg_temp.id('appX')), '44444444-4444-4444-4444-444444444444'::uuid,
  'the lead is set');
select is((select count(*) from audit_log where action = 'grant_application.lead_set' and object_id = pg_temp.id('appX')::text), 1::bigint,
  'and audited once');
select is((select array_agg(row(user_id, text, link)::text) from notifications where engine_key like 'gops:lead:' || pg_temp.id('appX') || ':%'),
  array[row('44444444-4444-4444-4444-444444444444'::uuid, 'You lead the Xylo Farms application for Rural business grant p1.',
            '/clients/' || (select f from fx) || '/grants/applications/' || pg_temp.id('appX'))::text],
  'the new lead is told, once');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id('appF'), '44444444-4444-4444-4444-444444444444');
reset role;
select is((select text from notifications where engine_key like 'gops:lead:' || pg_temp.id('appF') || ':%'),
  'Test data: You lead the Xylo Farms application for TEST DATA: Rural business grant.', 'a lead of a test-data application is told it is test data');

set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_application_lead_set(pg_temp.id('appX'), '66666666-6666-6666-6666-666666666666')$$, '42501', null,
  'staff not assigned to the workspace do not reach it');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_application_lead_set(pg_temp.id('appX2'), '11111111-1111-1111-1111-111111111111')$$, 'GR004', null,
  'staff choose only themselves');
select lives_ok($$select grant_application_lead_set(pg_temp.id('appX2'), '44444444-4444-4444-4444-444444444444')$$,
  'staff of the workspace take an application with no lead');
select lives_ok($$select grant_application_lead_set(pg_temp.id('appX2'), '44444444-4444-4444-4444-444444444444')$$,
  'the same lead again changes nothing');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_application_lead_set(pg_temp.id('appX2'), '33333333-3333-3333-3333-333333333333')$$,
  'an admin can lead any application of the agency');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_application_lead_set(pg_temp.id('appX2'), '44444444-4444-4444-4444-444444444444')$$, 'GR004', null,
  'staff do not replace an existing lead');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select lives_ok($$select grant_application_lead_set(pg_temp.id('appY'), '66666666-6666-6666-6666-666666666666')$$, 'S2 leads Wy''s application');
reset role;
select is((select array_agg(lead_user_id order by id) from grant_applications where id in (pg_temp.id('appX2'), pg_temp.id('appY'))),
  array['33333333-3333-3333-3333-333333333333', '66666666-6666-6666-6666-666666666666']::uuid[], 'the admin replaced the staff lead');
select is((select count(*) from audit_log where action = 'grant_application.lead_set' and object_id = pg_temp.id('appX2')::text), 2::bigint,
  'the repeat wrote no audit row');

-- ---------------------------------------------------------------- a lead who lost access (Review Focus 5)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_workspace_staff_set(pg_temp.id('Wx'), '{}')$$, 'the lead is taken off the workspace');
reset role;
select is((select array_agg(lead_user_id order by id) from grant_applications where id in (pg_temp.id('appX'), pg_temp.id('appX2'))),
  array[null, '33333333-3333-3333-3333-333333333333']::uuid[], 'their lead is cleared, the admin''s lead stays');
select is((select array_agg(user_id order by user_id) from notifications where engine_key like 'gops:lead_cleared:' || pg_temp.id('appX') || ':%'),
  array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333']::uuid[], 'and the owners and admins are told');
select is((select row(before, after, actor_user_id)::text from audit_log
           where action = 'grant_application.lead_set' and object_id = pg_temp.id('appX')::text order by id desc limit 1),
  row('{"lead_user_id": "44444444-4444-4444-4444-444444444444"}'::jsonb, '{"lead_user_id": null}'::jsonb,
      '11111111-1111-1111-1111-111111111111'::uuid)::text,
  'the cleared lead is audited as a lead change to no one, by the person who took them off (stage 2, T1 M3)');
delete from grant_workspaces where id = pg_temp.id('Wy');
select is(array[(select text from notifications where engine_key = 'gops:lead_cleared:' || pg_temp.id('appX') || ':11111111-1111-1111-1111-111111111111'),
                (select text from notifications where engine_key = 'gops:lead_cleared:' || pg_temp.id('appF') || ':11111111-1111-1111-1111-111111111111')],
  array['No one leads the Xylo Farms application for Rural business grant p1 now. Choose a new lead.',
        'Test data: No one leads the Xylo Farms application for TEST DATA: Rural business grant now. Choose a new lead.'],
  'the live notice is plain; the test-data one starts with "Test data: "');
select is((select count(*) from notifications where engine_key like 'gops:lead_cleared:%'), 4::bigint,
  'a workspace that is deleted with its staff tells no one about its leads (appX and appF told the owner and the admin)');

-- taken off the client account (T1 M5): the staff row goes by its key to client_assignments, which clears the lead
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_workspace_staff_set(pg_temp.id('Wx'), array['44444444-4444-4444-4444-444444444444']::uuid[]);
select grant_application_lead_set(pg_temp.id('appX2'), '44444444-4444-4444-4444-444444444444');
reset role;
delete from client_assignments where user_id = '44444444-4444-4444-4444-444444444444';
select is((select lead_user_id from grant_applications where id = pg_temp.id('appX2')), null::uuid,
  'a lead taken off the client account loses the lead (the staff row goes with the assignment)');
select is((select array_agg(user_id order by user_id) from notifications where engine_key like 'gops:lead_cleared:' || pg_temp.id('appX2') || ':%'),
  array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333']::uuid[], 'and the owners and admins are told');

-- ---------------------------------------------------------------- the preparation track (spec §5.1) and the stage guard (§5.8, C-1)

select lives_ok($$update grant_applications set prep_track = 'outside' where id = pg_temp.id('appX')$$, 'a track is set once');
select throws_ok($$update grant_applications set prep_track = 'platform' where id = pg_temp.id('appX')$$, '22023', null,
  'and never changes, whoever writes');
select throws_ok($$update grant_applications set stage = 'strategy_in_progress' where id = pg_temp.id('appX')$$, 'GR512', null,
  'an outside-track application never enters a strategy stage');
select throws_ok($$update grant_applications set stage = 'strategy_approval' where id = pg_temp.id('appX')$$, 'GR512', null,
  'nor strategy approval');
update grant_applications set stage = 'strategy_approval' where id = pg_temp.id('appX2');
select lives_ok($$update grant_applications set stage = 'drafting' where id = pg_temp.id('appX2')$$,
  'with no track, strategy_approval to drafting passes (another phase''s move, C-1)');

-- ---------------------------------------------------------------- who may call what

select is(array[has_function_privilege('anon', 'public.grant_application_lead_set(bigint, uuid)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_application_lead_set(bigint, uuid)', 'execute')],
  array[false, true], 'members set the lead; anonymous callers cannot');
select is(array[has_function_privilege('authenticated', 'private.grant_ops_reachable_users(bigint)', 'execute'),
                has_function_privilege('service_role', 'private.grant_ops_reachable_users(bigint)', 'execute')],
  array[false, false], 'the reach helper is SQL''s only');
select is(private.grant_ops_reachable_users(pg_temp.id('Wx')) @> array['11111111-1111-1111-1111-111111111111',
  '33333333-3333-3333-3333-333333333333']::uuid[], true, 'owners and admins reach every workspace');

select * from finish();
rollback;
