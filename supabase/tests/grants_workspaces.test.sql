begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(52);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 1 (spec §4.1, §8, §9.1): one private grant workspace per company of a funding client, the staff on it, who
-- reaches it, and the alert to each person assigned. Fixtures (superuser; rolled back at the end):
-- agency 1: O owner, A admin, S1 and S2 staff assigned to client F (funding pack), U staff not assigned to F; companies X and Y in F,
-- each with one contact (cX, cY), and Z with none (the finder's clean-up). Agency 2: O2 owner of client G. P: signed in with a live
-- session, member of no agency (the nearest a partner comes: partners sign in to the partner portal, never as agency members).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('X'), ('Y'), ('Z')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || name from companies where name in ('X', 'Y');

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select id from companies where name = 'X') as x, (select id from companies where name = 'Y') as y,
       (select id from companies where name = 'Z') as z,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy;
grant select on fx to authenticated;
-- the workspaces the tests create, by company name
create temp table ws (name text, id bigint);
grant select, insert on ws to authenticated;
create function pg_temp.w(p_name text) returns bigint language sql stable as $$ select id from ws where name = p_name $$;
grant execute on function pg_temp.w(text) to authenticated;

create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;

-- ---------------------------------------------------------------- O creates X's workspace with S1

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok(
  $$insert into ws select 'X', grant_workspace_create((select f from fx), (select x from fx), (select cx from fx), array['44444444-4444-4444-4444-444444444444']::uuid[])$$,
  'an owner creates X''s workspace with S1');
select is((select array_agg(action order by id) from audit_log where object_type = 'grant_workspace' and object_id = pg_temp.w('X')::text),
  array['grant_workspace.create', 'grant_workspace.staff'], 'the create and the staff assignment are audited');

-- ---------------------------------------------------------------- who sees it

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from grant_workspaces), 1::bigint, 'S1 sees X workspace');
select is((select count(*) from grant_workspace_staff), 1::bigint, 'S1 sees who works on it');
select is((select count(*) from notifications where user_id = '44444444-4444-4444-4444-444444444444'), 1::bigint, 'S1 told about assignment');
select is((select text || ' ' || link from notifications where user_id = '44444444-4444-4444-4444-444444444444'),
  'You were assigned to X''s grant workspace. /clients/' || (select f from fx) || '/grants/customers/' || pg_temp.w('X'),
  'the alert names the company and links to the workspace');
select throws_ok($$select grant_workspace_create((select f from fx), (select y from fx), (select cy from fx), array[]::uuid[])$$,
  'GR004', null, 'staff cannot create');
select throws_ok($$select grant_workspace_staff_set(pg_temp.w('X'), array[]::uuid[])$$, 'GR004', null, 'staff cannot change who works on it');
select throws_ok($$select grant_workspace_archive(pg_temp.w('X'))$$, 'GR004', null, 'staff cannot archive it');

select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_workspaces), 0::bigint, 'S2 sees nothing');

select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_workspaces), 0::bigint, 'other agency sees nothing');
select throws_ok($$select grant_workspace_create((select f from fx), (select y from fx), (select cy from fx), array[]::uuid[])$$,
  '42501', null, 'another agency cannot create a workspace in this client');
select throws_ok($$select grant_workspace_staff_set(pg_temp.w('X'), array[]::uuid[])$$, '42501', null, 'nor change its staff');
-- in O2's own client: X (which has a workspace) and a company that does not exist read alike, so no company id can be probed
select throws_ok($$select grant_workspace_create((select g from fx), (select x from fx), null, array[]::uuid[])$$,
  '23503', 'This company is not in this client account.', 'another agency''s company id reads as not found');
select throws_ok($$select grant_workspace_create((select g from fx), -1, null, array[]::uuid[])$$,
  '23503', 'This company is not in this client account.', 'the same as a company that does not exist');

select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select is((select count(*) from grant_workspaces), 0::bigint, 'an owner without MFA sees nothing');
reset role;

set local role anon;
select throws_ok($$select count(*) from grant_workspaces$$, '42501', null, 'anon does not');
reset role;

-- ---------------------------------------------------------------- the rules

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_workspace_create((select f from fx), (select x from fx), (select cy from fx), array[]::uuid[])$$,
  '23503', null, 'contact must belong to company');
select throws_ok($$select grant_workspace_staff_set(pg_temp.w('X'), array['77777777-7777-7777-7777-777777777777']::uuid[])$$,
  'GR005', null, 'staff must be assigned to the client');
select throws_ok($$update grant_workspaces set company_id = (select y from fx) where id = pg_temp.w('X')$$,
  '42501', null, 'company_id immutable');
select throws_ok($$select grant_workspace_create((select f from fx), (select x from fx), (select cx from fx), array[]::uuid[])$$,
  '23505', null, 'one workspace per company');
select throws_ok($$insert into grant_workspaces (client_id, company_id) select f, y from fx$$,
  '42501', null, 'members write workspaces only through the functions');
reset role;
select throws_ok($$update grant_workspaces set company_id = (select y from fx)$$, '42501', null, 'the trigger keeps the company for every writer');

-- ---------------------------------------------------------------- Y's workspace: two companies of one client share nothing (R1)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok(
  $$insert into ws select 'Y', grant_workspace_create((select f from fx), (select y from fx), (select cy from fx), array['66666666-6666-6666-6666-666666666666']::uuid[])$$,
  'an owner creates Y''s workspace in the same client with S2');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array_agg(id) from grant_workspaces), array[pg_temp.w('X')], 'S1 sees exactly X''s workspace, not Y''s');
select is((select array_agg(distinct workspace_id) from grant_workspace_staff), array[pg_temp.w('X')], 'and only X''s staff rows');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select array_agg(id) from grant_workspaces), array[pg_temp.w('Y')], 'S2 sees exactly Y''s workspace');
select is((select text from notifications where user_id = '66666666-6666-6666-6666-666666666666'), 'You were assigned to Y''s grant workspace.',
  'S2''s alert names Y');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_workspaces), 2::bigint, 'admin sees every workspace');
reset role;
select throws_ok($$insert into agency_members (agency_id, user_id, role) select id, '33333333-3333-3333-3333-333333333333', 'partner' from agencies where name = 'agency-1'$$,
  '23514', null, 'no agency member is a partner (partners sign in to the partner portal, not with a database session)');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(array[(select count(*) from grant_workspaces), (select count(*) from grant_workspace_staff)], array[0, 0]::bigint[],
  'a signed-in person with no agency membership sees no workspace and no staff row');

-- ---------------------------------------------------------------- the admin adds S2 to X; S1 leaves and comes back after a rename

select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok(
  $$select grant_workspace_staff_set(pg_temp.w('X'), array['44444444-4444-4444-4444-444444444444', '66666666-6666-6666-6666-666666666666']::uuid[])$$,
  'an admin adds S2 to X');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from notifications where user_id = '66666666-6666-6666-6666-666666666666'), 2::bigint, 'S2 is told about X too');
select is((select array_agg(id order by id) from grant_workspaces), array[pg_temp.w('X'), pg_temp.w('Y')], 'S2 now sees both');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select repeats from notifications where user_id = '44444444-4444-4444-4444-444444444444'), 1, 'S1, assigned already, is not told again');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_workspace_staff_set(pg_temp.w('X'), array['66666666-6666-6666-6666-666666666666']::uuid[]);
reset role;
update companies set name = 'X Renamed' where name = 'X';
set local role authenticated;
select grant_workspace_staff_set(pg_temp.w('X'), array['44444444-4444-4444-4444-444444444444', '66666666-6666-6666-6666-666666666666']::uuid[]);
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select repeats || ' ' || text from notifications where user_id = '44444444-4444-4444-4444-444444444444'),
  '2 You were assigned to X Renamed''s grant workspace.', 'a repeat after a rename carries the new text');
reset role;

-- removing S1's client assignment removes the workspace assignment (cascade)
delete from client_assignments where user_id = '44444444-4444-4444-4444-444444444444';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from grant_workspaces), 0::bigint, 'S1 then sees nothing');
reset role;
select is((select array_agg(user_id) from grant_workspace_staff where workspace_id = pg_temp.w('X')), array['66666666-6666-6666-6666-666666666666']::uuid[],
  'S1''s workspace row went with the client assignment');

-- ---------------------------------------------------------------- archive

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_workspace_archive(pg_temp.w('X'))$$, 'an owner archives the workspace');
select is((select status || ' ' || (archived_at is not null) from grant_workspaces where id = pg_temp.w('X')), 'archived true',
  'it is archived, with the time');
select is((select count(*) from audit_log where action = 'grant_workspace.archive' and object_id = pg_temp.w('X')::text), 1::bigint,
  'the archive is audited');

-- ---------------------------------------------------------------- the finder's company clean-up keeps a grant customer

select lives_ok($$insert into ws select 'Z', grant_workspace_create((select f from fx), (select z from fx), null, array[]::uuid[])$$,
  'a workspace needs no primary contact');
reset role;
-- Z has no contact, deal, audit or lead: only its workspace keeps it
select is(private.outbound_finder_company_remove((select f from fx), (select z from fx)), 'grant_workspace',
  'the finder''s clean-up keeps a company with a grant workspace, and says why');
select is(array[(select count(*) from companies where id = (select z from fx)), (select count(*) from grant_workspaces where id = pg_temp.w('Z'))],
  array[1, 1]::bigint[], 'the company and its workspace stay');

-- ---------------------------------------------------------------- the helpers later tasks call

select is((select array_agg(u order by u) from unnest(private.grant_admins((select f from fx))) u),
  array['11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555']::uuid[], 'grant_admins: the agency''s owners and admins');
select is(private.grant_workspace_audience(pg_temp.w('X')), array['66666666-6666-6666-6666-666666666666']::uuid[],
  'grant_workspace_audience: the assigned staff');
select private.grant_notify(f, array['11111111-1111-1111-1111-111111111111']::uuid[], 'Test alert', '/clients/' || f || '/grants', 'test') from fx;
select private.grant_notify(f, array['11111111-1111-1111-1111-111111111111']::uuid[], 'Test alert', '/clients/' || f || '/grants', 'test') from fx;
select is((select repeats from notifications where engine_key = 'test:11111111-1111-1111-1111-111111111111'), 2,
  'grant_notify: the same key again counts a repeat');
-- U (staff not assigned to F) and O2 (another agency) do not reach F
select private.grant_notify(f, array['77777777-7777-7777-7777-777777777777', '22222222-2222-2222-2222-222222222222']::uuid[], 'Test alert',
  '/clients/' || f || '/grants', 'outside') from fx;
select is((select count(*) from notifications where engine_key like 'outside:%'), 0::bigint, 'no alert for a person who does not reach the client');
update clients set deleted_at = now(), deleted_from_status = 'active' where name = 'F';
select private.grant_notify(f, array['11111111-1111-1111-1111-111111111111']::uuid[], 'Test alert', '/clients/' || f || '/grants', 'deleted') from fx;
select is((select count(*) from notifications where engine_key like 'deleted:%'), 0::bigint, 'nor for a Deleted client');

select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['private.grant_workspace_ids()', 'private.grant_workspace_company_fixed()', 'private.grant_admins(bigint)',
                             'private.grant_workspace_audience(bigint)', 'private.grant_notify(bigint, uuid[], text, text, text)',
                             'private.outbound_finder_company_remove(bigint, bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['private.grant_workspace_ids() authenticated'],
  'of this migration''s private functions, only grant_workspace_ids is callable by an API role (authenticated, for the policies)');
select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['public.grant_workspace_create(bigint, bigint, bigint, uuid[])', 'public.grant_workspace_staff_set(bigint, uuid[])',
                             'public.grant_workspace_archive(bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_workspace_archive(bigint) authenticated', 'public.grant_workspace_create(bigint, bigint, bigint, uuid[]) authenticated',
        'public.grant_workspace_staff_set(bigint, uuid[]) authenticated'],
  'the three writers are callable by authenticated only (not anon, not the service role)');
select is((select count(*) from pg_proc p
           where p.proname in ('grant_workspace_ids', 'grant_workspace_create', 'grant_workspace_staff_set', 'grant_workspace_archive',
                               'grant_notify', 'grant_workspace_audience', 'grant_admins')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
  7::bigint, 'every grant workspace function is security definer with an empty search_path');

select * from finish();
rollback;
