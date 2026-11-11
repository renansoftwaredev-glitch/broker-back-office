begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(18);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- app_shell (Task 99) and agency_hq_summary's has_contact (Task 92-9, C126; it replaced clients_with_contacts): reads combined into one
-- call, each under the caller's own row-level security. Fixtures
-- (superuser; rolled back at the end): M = owner of agency 1 (a demo agency)   S = staff of agency 1, assigned to A   M2 = owner of agency 2.
-- Clients A and B (agency 1) and C (agency 2). M has two open tasks and a done one; S has one open task. A and C have a contact, B none.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name, is_demo) values ('agency-1', true), ('agency-2', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, tag_options, created_at)
  select a.id, v.c, 'America/Chicago', '{vip}', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'B'), ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into tasks (client_id, title, assignee_user_id, done_at)
  select c.id, v.t, v.u::uuid, v.done
  from clients c
  join (values
    ('A', 'm1', '11111111-1111-1111-1111-111111111111', null::timestamptz),
    ('B', 'm2', '11111111-1111-1111-1111-111111111111', null),
    ('A', 'm3', '11111111-1111-1111-1111-111111111111', now()),
    ('A', 's1', '44444444-4444-4444-4444-444444444444', null)) v (c, t, u, done) on v.c = c.name;

insert into contacts (client_id, first_name) select id, 'k' from clients where name in ('A', 'C');
create function pg_temp.with_contacts() returns text language sql as $$
  select coalesce(string_agg(s.name, ',' order by s.name), '') from public.agency_hq_summary() s where s.has_contact
$$;
grant execute on function pg_temp.with_contacts() to authenticated;

create function pg_temp.names(p_shell jsonb) returns text language sql as $$
  select coalesce(string_agg(x ->> 'name', ',' order by o), '') from jsonb_array_elements(p_shell -> 'clients') with ordinality j (x, o)
$$;
create function pg_temp.entitled(p_shell jsonb) returns text language sql as $$
  select coalesce(string_agg(c.name, ',' order by c.name), '')
  from jsonb_array_elements(p_shell -> 'entitlements') e join public.clients c on c.id = (e ->> 'client_id')::bigint
$$;
grant execute on function pg_temp.names(jsonb), pg_temp.entitled(jsonb) to authenticated;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.names(app_shell()), 'A,B', 'the clients the owner reaches, by name');
select is((select array(select k from jsonb_object_keys(app_shell() -> 'clients' -> 0) k order by k)),
  '{agencies,agency_id,id,name,pack_key,pack_version,status,tag_options,timezone}'::text[], 'each with the columns the shell and a client page read');
select is(app_shell() #> '{clients,0,agencies}', '{"is_demo": true}'::jsonb, 'and its agency''s demo flag');
select is(app_shell() -> 'roles', jsonb_build_array(jsonb_build_object('agency_id', (select id from agencies where name = 'agency-1'), 'role', 'owner')),
  'the caller''s roles');
select is(pg_temp.entitled(app_shell()), 'A,B', 'a plan for each listed client');
select is((app_shell() ->> 'open_tasks')::int, 2, 'the caller''s own open tasks only');
select is(app_shell() -> 'approvals', '[]'::jsonb, 'no approvals waiting');
select is(pg_temp.with_contacts(), 'A', 'has_contact: the owner''s clients that have a contact; another agency''s are left out');

-- ---------------------------------------------------------------- staff S (assigned to A), owner M2 of another agency, M without MFA
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is(pg_temp.names(app_shell()) || ':' || pg_temp.entitled(app_shell()) || ':' || (app_shell() ->> 'open_tasks'), 'A:A:1',
  'staff get the client they are assigned to, its plan and their own task');
select is(pg_temp.with_contacts(), 'A', 'has_contact: staff learn only about the client they are assigned to');

reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is(pg_temp.names(app_shell()) || ':' || (app_shell() ->> 'open_tasks'), 'C:0', 'another agency gets only its own client');
select is(app_shell() #> '{clients,0,agencies}', '{"is_demo": false}'::jsonb, 'and a real agency is not a demo');
select is(pg_temp.with_contacts(), 'C', 'has_contact: another agency learns only about its own client');

reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select is(pg_temp.names(app_shell()) || ':' || pg_temp.entitled(app_shell()), ':', 'an owner without MFA gets no client and no plan');
select is(pg_temp.with_contacts(), '', 'has_contact: and learns about no client''s contacts');

-- ---------------------------------------------------------------- the function itself
reset role;
select is((select p.prosecdef::text || ':' || array_to_string(p.proconfig, ';') from pg_proc p where p.oid = 'public.app_shell()'::regprocedure),
  'false:search_path=""', 'security invoker with an empty search_path');
select ok(not has_function_privilege('anon', 'public.app_shell()', 'execute'), 'anon cannot call it');
select ok(has_function_privilege('authenticated', 'public.app_shell()', 'execute'), 'members can');

select * from finish();
rollback;
