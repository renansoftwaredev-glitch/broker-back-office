begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(29);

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

-- Money and vault grants (Funding Task 1, spec §3): owners and admins hold every power on their agency's clients; a staff member holds
-- money or vault on a client only through a grant, which needs an assignment to that client and ends with it. Every grant change is audited.
-- Fixtures (superuser; rolled back at the end). Agency 1 has clients A and B; agency 2 has no client.
-- M  = owner of agency 1   D = admin of agency 1   S = staff (assigned to A, no grant)   G = staff (assigned to A, money and vault on A)
-- S0 = staff of agency 1 (no assignment)   M2 = owner of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name) select id, v.n from agencies, (values ('A'), ('B')) v (n) where agencies.name = 'agency-1';
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.u::uuid
  from clients c, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u)
  where c.name = 'A';
insert into client_grants (client_id, user_id, kind)
  select c.id, '66666666-6666-6666-6666-666666666666', k from clients c, (values ('money'), ('vault')) k (k) where c.name = 'A';

create temp table fx as
select
  (select id from agencies where name = 'agency-1') as agency1,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  '77777777-7777-7777-7777-777777777777'::uuid as s0,
  (select id from agency_members where user_id = '44444444-4444-4444-4444-444444444444') as member_s;
grant select on fx to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- client_powers: owner M, admin D, staff G and S (MFA done)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(t,t,t)', 'an owner has every power');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(t,t,t)', 'an admin has every power');
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2'); end $$;
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,t,t)', 'staff with both grants has money and vault');
-- each helper reads its own kind: G with money only, then vault only (superuser changes the grants), then both again
reset role;
delete from client_grants where user_id = '66666666-6666-6666-6666-666666666666' and kind = 'vault';
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2'); end $$;
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,t,f)', 'staff with the money grant only has money, not vault');
reset role;
delete from client_grants where user_id = '66666666-6666-6666-6666-666666666666';
insert into client_grants (client_id, user_id, kind) select a, '66666666-6666-6666-6666-666666666666', 'vault' from fx;
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2'); end $$;
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,f,t)', 'staff with the vault grant only has vault, not money');
reset role;
insert into client_grants (client_id, user_id, kind) select a, '66666666-6666-6666-6666-666666666666', 'money' from fx;
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,f,f)', 'assigned staff without a grant has no power');

-- ---------------------------------------------------------------- M without MFA; M2 of the other agency
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,f,f)', 'no power without MFA');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,f,f)', 'another agency has no power');

-- ---------------------------------------------------------------- staff S
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select grant_set((select a from fx), '44444444-4444-4444-4444-444444444444', 'money', true)$$, 'CR007', null, 'staff cannot grant');

-- ---------------------------------------------------------------- admin D
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select lives_ok($$select grant_set((select a from fx), '44444444-4444-4444-4444-444444444444', 'money', true)$$, 'an admin grants money to assigned staff');
select is((select action || ':' || object_id || ':' || (after ->> 'grant') from audit_log order by id desc limit 1), 'grant.added:44444444-4444-4444-4444-444444444444:money', 'the grant is audited with ids only');
select lives_ok($$select set_client_assignments((select member_s from fx), array[(select a from fx), (select b from fx)])$$, 'an admin adds client B to S''s assignments');
select is((select count(*) from client_grants where user_id = '44444444-4444-4444-4444-444444444444' and client_id = (select a from fx)), 1::bigint, 'changing S''s other assignments keeps S''s grants on A');   -- pre-flight F4: assignment writes change only the difference
-- a grant is per client: S (money on A, also assigned to B) has no power on B
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select row(admin, money, vault)::text from client_powers((select b from fx))), '(f,f,f)', 'a grant on one client gives nothing on another');
-- the owner of another agency cannot reach A, so require_client_admin refuses as for a client that does not exist (42501)
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select grant_set((select a from fx), '44444444-4444-4444-4444-444444444444', 'vault', true)$$, '42501', null, 'another agency''s owner cannot grant');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select throws_ok($$select grant_set((select a from fx), '44444444-4444-4444-4444-444444444444', 'admin', true)$$, '23514', null, 'a grant is money or vault');
select throws_ok($$select grant_set((select a from fx), '11111111-1111-1111-1111-111111111111', 'vault', true)$$, '22023', null, 'owners need no grant');
select throws_ok($$select grant_set((select a from fx), (select s0 from fx), 'vault', true)$$, '23503', null, 'a grant needs an assignment');
select throws_ok($$insert into client_grants (client_id, user_id, kind) select a, '44444444-4444-4444-4444-444444444444', 'vault' from fx$$, '42501', null, 'nobody writes grants directly');
-- turning one grant off leaves the other (G keeps money), then G gets vault back
select lives_ok($$select grant_set((select a from fx), '66666666-6666-6666-6666-666666666666', 'vault', false)$$, 'an admin removes a grant');
select is((select string_agg(kind, ',' order by kind) from client_grants where user_id = '66666666-6666-6666-6666-666666666666'), 'money', 'only the removed grant goes');
-- no update bypasses the audit: a grant changes only by a delete and an insert (service_role has the update privilege)
reset role;
set local role service_role;
select throws_ok($$update client_grants set kind = 'vault' where user_id = '66666666-6666-6666-6666-666666666666'$$, '0A000', null, 'a service-role update of a grant is refused');
reset role;
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
do $$ begin perform grant_set((select a from fx), '66666666-6666-6666-6666-666666666666', 'vault', true); end $$;

-- set_client_assignments(member_s, array[b]) drops S's assignment to A (FC14)
do $$ begin perform set_client_assignments((select member_s from fx), array[(select b from fx)]); end $$;
select is((select count(*) from client_grants where user_id = '44444444-4444-4444-4444-444444444444' and client_id = (select a from fx)), 0::bigint, 'removing the assignment removes the grants');
select is((select (before ->> 'grant') || ':' || actor_user_id from audit_log where action = 'grant.removed' order by id desc limit 1), 'money:55555555-5555-5555-5555-555555555555', 'a grant that ends with its assignment is audited, with the actor');

-- ---------------------------------------------------------------- superuser, last: G still holds money and vault on A
reset role;
-- the one update allowed: the foreign key clearing created_by when the account that gave the grant (D, G's vault) is deleted
select lives_ok($$delete from auth.users where id = '55555555-5555-5555-5555-555555555555'$$, 'the account that gave a grant can be deleted');
select is((select count(*) from client_grants where user_id = '66666666-6666-6666-6666-666666666666' and kind = 'vault' and created_by is null), 1::bigint, 'the grant stays, without its creator');
select lives_ok($$delete from agencies where id = (select agency1 from fx)$$, 'an agency delete cascades through grant rows without failing on their audit');

-- ---------------------------------------------------------------- catalog
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r) from unnest(array['public.grant_set(bigint,uuid,text,boolean)', 'public.client_powers(bigint)']) f, unnest(array['anon', 'authenticated']) r), array[false, true, false, true], 'grant_set and client_powers are for authenticated only');
select is((select array_agg(has_function_privilege(r, f, 'execute')) from unnest(array['private.audit_client_grants()', 'private.freeze_client_grants()']) f, unnest(array['anon', 'authenticated', 'service_role']) r),
  array_fill(false, array[6]), 'the grant trigger functions are executable by no API role');

select * from finish();
rollback;
