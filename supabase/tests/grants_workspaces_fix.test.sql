begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions), as in grants_workspaces.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(30);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 9, ruling T9-a (Task 1's deferred findings): grant_workspace_create's contact and staff default to none, the
-- primary contact changes only through grant_workspace_contact_set (a contact of the workspace's company), grant_workspace_unarchive for
-- owners and admins, and an archived workspace's staff and contact do not change (22023). Fixtures (superuser; rolled back at the end):
-- agency 1: O owner, A admin, S1 staff assigned to client F; companies X (contacts cX, cX2) and Y (contact cY) in F. Agency 2: O2.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('X'), ('Y')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name)
  select k.client_id, k.id, v.f from companies k join (values ('X', 'cX'), ('X', 'cX2'), ('Y', 'cY')) v (n, f) on v.n = k.name;

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from companies where name = 'X') as x, (select id from companies where name = 'Y') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cX2') as cx2,
       (select id from contacts where first_name = 'cY') as cy;
grant select on fx to authenticated;
create temp table ws (name text, id bigint);
grant select, insert on ws to authenticated;
create function pg_temp.w(p_name text) returns bigint language sql stable as $$ select id from ws where name = p_name $$;
grant execute on function pg_temp.w(text) to authenticated;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
-- the primary contact of a workspace, read past RLS
create function pg_temp.primary_of(p_name text) returns bigint language sql stable security definer as $$
  select primary_contact_id from public.grant_workspaces where id = (select id from ws where name = p_name) $$;
grant execute on function pg_temp.primary_of(text) to authenticated;

-- ---------------------------------------------------------------- 1. the contact and the staff default to none

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$insert into ws select 'X', grant_workspace_create((select f from fx), (select x from fx))$$,
  'a workspace is created with the client and the company alone');
select is(array[pg_temp.primary_of('X'), (select count(*) from grant_workspace_staff where workspace_id = pg_temp.w('X'))], array[null, 0]::bigint[],
  'with no primary contact and no staff');
select lives_ok($$insert into ws select 'Y', grant_workspace_create((select f from fx), (select y from fx), (select cy from fx))$$,
  'and with a primary contact but no staff list');
select is(pg_temp.primary_of('Y'), (select cy from fx), 'which keeps that contact');

-- ---------------------------------------------------------------- 2. the primary contact changes only to a contact of the company

select lives_ok($$select grant_workspace_contact_set(pg_temp.w('X'), (select cx from fx))$$, 'an owner sets X''s primary contact to cX');
select is(pg_temp.primary_of('X'), (select cx from fx), 'the contact is set');
select is((select array[before, after] from audit_log where action = 'grant_workspace.contact' and object_id = pg_temp.w('X')::text),
  array[jsonb_build_object('primary_contact_id', null), jsonb_build_object('primary_contact_id', (select cx from fx))],
  'the change is audited with the contact before and after');
select throws_ok($$select grant_workspace_contact_set(pg_temp.w('X'), (select cy from fx))$$,
  '23503', 'The primary contact must be a contact of the company.', 'a contact of another company is refused (the create''s own check)');
select throws_ok($$select grant_workspace_contact_set(pg_temp.w('X'), -1)$$, '23503', null, 'so is a contact that does not exist');
select lives_ok($$select grant_workspace_contact_set(pg_temp.w('X'), (select cx from fx))$$, 'setting the same contact again is accepted');
select is((select count(*) from audit_log where action = 'grant_workspace.contact' and object_id = pg_temp.w('X')::text), 1::bigint,
  'and writes no second audit row');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_workspace_contact_set(pg_temp.w('X'), (select cx2 from fx))$$, 'an admin moves it to cX2');
select lives_ok($$select grant_workspace_contact_set(pg_temp.w('X'), null)$$, 'and clears it');
select is(pg_temp.primary_of('X'), null::bigint, 'X has no primary contact again');

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_workspace_contact_set(pg_temp.w('Y'), (select cy from fx))$$, 'GR004', null,
  'staff cannot change the primary contact (the authorization of grant_workspace_staff_set)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_workspace_contact_set(pg_temp.w('Y'), (select cy from fx))$$, '42501', null, 'nor can another agency');
select throws_ok($$select grant_workspace_contact_set(-1, null)$$, '42501', null, 'a workspace that does not exist reads the same');

-- ---------------------------------------------------------------- 3 and 4. archived: nothing changes until an owner or admin restores it

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_workspace_archive(pg_temp.w('Y'));
select throws_ok($$select grant_workspace_staff_set(pg_temp.w('Y'), array['44444444-4444-4444-4444-444444444444']::uuid[])$$,
  '22023', null, 'an archived workspace''s staff do not change');
select throws_ok($$select grant_workspace_contact_set(pg_temp.w('Y'), null)$$, '22023', null, 'nor its primary contact');

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_workspace_unarchive(pg_temp.w('Y'))$$, 'GR004', null, 'staff cannot restore a workspace');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_workspace_unarchive(pg_temp.w('Y'))$$, '42501', null, 'nor can another agency');

select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_workspace_unarchive(pg_temp.w('Y'))$$, 'an admin restores it');
select is((select status || ' ' || (archived_at is null) from grant_workspaces where id = pg_temp.w('Y')), 'active true',
  'it is active again, with no archive time');
select is((select array[before, after] from audit_log where action = 'grant_workspace.unarchive' and object_id = pg_temp.w('Y')::text),
  array['{"status": "archived"}', '{"status": "active"}']::jsonb[], 'the restore is audited');
select lives_ok($$select grant_workspace_unarchive(pg_temp.w('Y'))$$, 'restoring an active workspace is accepted');
select is((select count(*) from audit_log where action = 'grant_workspace.unarchive'), 1::bigint, 'and changes nothing');
select lives_ok($$select grant_workspace_staff_set(pg_temp.w('Y'), array['44444444-4444-4444-4444-444444444444']::uuid[])$$,
  'once restored, its staff change again');
reset role;

-- ---------------------------------------------------------------- who may call them

select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['public.grant_workspace_contact_set(bigint, bigint)', 'public.grant_workspace_unarchive(bigint)',
                             'public.grant_workspace_create(bigint, bigint, bigint, uuid[])', 'public.grant_workspace_staff_set(bigint, uuid[])']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_workspace_contact_set(bigint, bigint) authenticated', 'public.grant_workspace_create(bigint, bigint, bigint, uuid[]) authenticated',
        'public.grant_workspace_staff_set(bigint, uuid[]) authenticated', 'public.grant_workspace_unarchive(bigint) authenticated'],
  'the new and the replaced writers are callable by authenticated only');
select is((select count(*) from pg_proc p
           where p.proname in ('grant_workspace_create', 'grant_workspace_staff_set', 'grant_workspace_contact_set', 'grant_workspace_unarchive')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
  4::bigint, 'each is security definer with an empty search_path');
select is((select count(*) from pg_proc where proname = 'grant_workspace_create'), 1::bigint, 'grant_workspace_create has one signature (replaced, not overloaded)');

select * from finish();
rollback;
