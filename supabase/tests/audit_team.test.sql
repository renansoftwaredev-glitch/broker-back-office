begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(81);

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

-- Audit log and team functions (GHL parity Task 20, spec §5.5, §7.9, §8.1).
-- pgrowlocks shows which row locks this transaction holds (rolled back with it).
create extension if not exists pgrowlocks with schema extensions;
-- Fixtures (superuser; rolled back at the end), as access.test.sql. Agency 1 has clients A and B, agency 2 has client C.
-- M  = owner of agency 1   D = admin of agency 1   SA = staff of agency 1 (assigned to A)   S0 = staff of agency 1 (no assignment)
-- M2 = owner of agency 2   O = outsider, member of no agency
-- The clients were created a day ago: the trigger skips settings rows of a client created in the running transaction (now() is
-- constant inside it), and these must be audited.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.n, now() - interval '1 day' from agencies a
  join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into locations (client_id, name) select id, 'loc' from clients;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
-- the pack create_client_with_pack applies below
insert into packs (key, version, archetype, name, definition) values
  ('testpack', 1, 'job-estimate', 'Test pack',
   '{"pipelines": [{"key": "sales", "name": "Sales", "stages": [{"key": "new_lead", "name": "New Lead", "kind": "open"}]}]}');

create temp table fx as
select
  (select id from agencies where name = 'agency-1') as agency1,
  (select id from agencies where name = 'agency-2') as agency2,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c,
  (select id from pipelines where name = 'Sales') as pa,
  '11111111-1111-1111-1111-111111111111'::uuid as m,
  '22222222-2222-2222-2222-222222222222'::uuid as m2,
  '33333333-3333-3333-3333-333333333333'::uuid as o,
  '44444444-4444-4444-4444-444444444444'::uuid as sa,
  '55555555-5555-5555-5555-555555555555'::uuid as d,
  '77777777-7777-7777-7777-777777777777'::uuid as s0,
  (select id from agency_members where user_id = '11111111-1111-1111-1111-111111111111') as member_m,
  (select id from agency_members where user_id = '55555555-5555-5555-5555-555555555555') as member_d,
  (select id from agency_members where user_id = '44444444-4444-4444-4444-444444444444') as member_sa,
  (select id from agency_members where user_id = '77777777-7777-7777-7777-777777777777') as member_s0,
  (select id from client_assignments) as sa_a;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- test helpers
-- as(user): the user's JWT claims after MFA, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- Runs p_sql as the current role and returns the number of audit_log rows it added that this role reads (the tests that use it run
-- as an owner or admin of agency 1, and every row they cause belongs to agency 1).
create function pg_temp.new_audit_rows(p_sql text) returns int language plpgsql as $$
declare
  v_before bigint := (select coalesce(max(id), 0) from public.audit_log);
begin
  execute p_sql;
  return (select count(*) from public.audit_log where id > v_before);
end $$;

-- the clients p_user is assigned to, in id order (as superuser)
create function pg_temp.assigned(p_user uuid) returns bigint[] language sql security definer as $$
  select coalesce(array_agg(client_id order by client_id), '{}') from public.client_assignments where user_id = p_user
$$;

-- ---------------------------------------------------------------- audit_log is append-only for every API role
do $$ begin perform pg_temp.as((select m from fx)); end $$;

select throws_ok($$insert into audit_log (agency_id, action) select agency1, 'x.y' from fx$$, '42501', null, 'nobody can write audit_log (owner, insert)');
select throws_ok($$update audit_log set action = 'x.y'$$, '42501', null, 'nobody can write audit_log (owner, update)');
select throws_ok($$delete from audit_log$$, '42501', null, 'nobody can write audit_log (owner, delete)');

reset role;
set local role service_role;

select throws_ok($$insert into audit_log (agency_id, action) select agency1, 'x.y' from fx$$, '42501', null, 'nobody can write audit_log (service_role, insert)');
select throws_ok($$update audit_log set action = 'x.y'$$, '42501', null, 'nobody can write audit_log (service_role, update)');
select throws_ok($$delete from audit_log$$, '42501', null, 'nobody can write audit_log (service_role, delete)');

reset role;

-- Action names: two or more lower-case parts joined by dots, each a letter then letters, digits or underscores; at most 100 characters.
select throws_ok($$insert into audit_log (agency_id, action) select agency1, 'Not An Action' from fx$$, '23514', null, 'action names follow area.verb');
select throws_ok(
  $$insert into audit_log (agency_id, action) select agency1, 'a.' || repeat('b', 99) from fx$$,
  '23514', null, 'action names are at most 100 characters');
select lives_ok(
  $$insert into audit_log (agency_id, action) select agency1, 'messaging.ghl_a2p_confirmed' from fx$$, 'an action name may hold digits after its first letter');
select throws_ok($$insert into audit_log (agency_id, action) select agency1, '_member.invited' from fx$$, '23514', null, 'each part of an action name starts with a letter');

-- ---------------------------------------------------------------- who reads it
do $$ begin perform pg_temp.as((select sa from fx)); end $$;

select is((select count(*) from audit_log), 0::bigint, 'staff read no audit_log rows');

do $$ begin perform pg_temp.as((select m from fx)); end $$;

select is(
  (select count(*) from audit_log where agency_id <> (select agency1 from fx)), 0::bigint,
  'an owner reads only their own agency''s rows');

-- ---------------------------------------------------------------- the settings trigger
do $$ begin perform pg_temp.as((select d from fx)); end $$;

update pipelines set name = 'Renamed' where id = (select pa from fx);
select is(
  (select action || '|' || (before ->> 'name') || '|' || (after ->> 'name') || '|' || actor_user_id from audit_log order by id desc limit 1),
  'settings.pipelines.update|Sales|Renamed|' || (select d from fx),
  'settings update is audited with before, after and actor');
select is(
  (select client_id from audit_log order by id desc limit 1), (select a from fx),
  'a settings row names its client');
select is(pg_temp.new_audit_rows($$update pipelines set name = name where id = (select pa from fx)$$), 0, 'no-op update writes no audit row');
select is(
  pg_temp.new_audit_rows($$select create_client_with_pack((select agency1 from fx), 'N', 'UTC', '{"name":"L"}', 'testpack', 1)$$), 1,
  'creating a client with a pack writes only client.created');
select is(
  (select action || '|' || actor_user_id from audit_log order by id desc limit 1),
  'client.created|' || (select d from fx),
  'the client.created row records the creator');

-- A location row is audited without its contact values (address, phone).
update locations set name = 'Main office', address = '1 Main St', phone = '+15555550123' where client_id = (select a from fx);
select is(
  (select array[before ? 'address', before ? 'phone', after ? 'address', after ? 'phone', (before::text || after::text) ~ 'Main St|5555550123',
                after ->> 'name' = 'Main office']
   from audit_log where action = 'settings.locations.update' order by id desc limit 1),
  array[false, false, false, false, false, true],
  'a location audit row holds neither the address nor the phone');

-- Billing (owners and admins): each write is one settings.client_billing row with the actor; a no-op save (the app upserts) writes none.
select is(pg_temp.new_audit_rows($$insert into client_billing (client_id, monthly_fee_cents) select a, 50000 from fx$$), 1, 'a billing insert writes one row');
select is(
  (select action || '|' || client_id || '|' || actor_user_id from audit_log order by id desc limit 1),
  'settings.client_billing.insert|' || (select a || '|' || d from fx),
  'the billing insert row names the client and the actor');
select is(
  pg_temp.new_audit_rows($$update client_billing set monthly_fee_cents = 60000 where client_id = (select a from fx)$$), 1, 'a billing update writes one row');
select is(
  (select action || '|' || (before ->> 'monthly_fee_cents') || '>' || (after ->> 'monthly_fee_cents') || '|' || actor_user_id
   from audit_log order by id desc limit 1),
  'settings.client_billing.update|50000>60000|' || (select d from fx),
  'the billing update row holds before, after and the actor');
select is(
  pg_temp.new_audit_rows($$insert into client_billing (client_id, monthly_fee_cents) select a, 60000 from fx
                          on conflict (client_id) do update set monthly_fee_cents = excluded.monthly_fee_cents$$),
  0, 'a no-op billing save writes no row');

-- Plans and prices (owners): an agency-level row with the actor, holding only the offer fields; updated_by alone is not a change.
do $$ begin perform pg_temp.as((select m from fx)); end $$;

select is(
  pg_temp.new_audit_rows($$insert into agency_offer (agency_id, annual_discount_bp, updated_by) select agency1, 1000, m from fx$$),
  1, 'a plans-and-prices insert writes one row');
select is(
  (select action || '|' || coalesce(client_id::text, 'none') || '|' || coalesce(before::text, 'none') || '|' || actor_user_id
   from audit_log order by id desc limit 1),
  'settings.agency_offer.insert|none|none|' || (select m from fx),
  'the plans-and-prices insert row is agency-level, with no before and the actor');
select is(
  (select array_agg(k order by k) from jsonb_object_keys((select after from audit_log order by id desc limit 1)) k),
  array['addons', 'annual_discount_bp', 'faq', 'guarantee', 'plans', 'terms'],
  'the row holds plans, guarantee, terms, annual_discount_bp, faq and addons only');
select is(
  pg_temp.new_audit_rows($$update agency_offer set annual_discount_bp = 1500, updated_by = (select m from fx) where agency_id = (select agency1 from fx)$$),
  1, 'a plans-and-prices update writes one row');
select is(
  (select action || '|' || (before ->> 'annual_discount_bp') || '>' || (after ->> 'annual_discount_bp') || '|' || actor_user_id
   from audit_log order by id desc limit 1),
  'settings.agency_offer.update|1000>1500|' || (select m from fx),
  'the plans-and-prices update row holds before, after and the actor');
select is(
  pg_temp.new_audit_rows($$insert into agency_offer (agency_id, annual_discount_bp, updated_by) select agency1, 1500, m from fx
                          on conflict (agency_id) do update set annual_discount_bp = excluded.annual_discount_bp, updated_by = excluded.updated_by$$),
  0, 'a no-op plans-and-prices save writes no row');
reset role;
select is(
  pg_temp.new_audit_rows($$update agency_offer set updated_by = null where agency_id = (select agency1 from fx)$$), 0,
  'a change of updated_by alone writes no row');

-- ---------------------------------------------------------------- team rules (A11)
do $$ begin perform pg_temp.as((select d from fx)); end $$;

select throws_ok($$select set_member_role((select member_sa from fx), 'owner')$$, 'CR012', null, 'an admin cannot make someone an owner');
select throws_ok($$select set_member_role((select member_m from fx), 'admin')$$, 'CR012', null, 'an admin cannot change an owner''s role');
select throws_ok($$select remove_member((select member_m from fx))$$, 'CR012', null, 'an admin cannot remove an owner');

do $$ begin perform pg_temp.as((select m from fx)); end $$;

select throws_ok($$select set_member_role((select member_m from fx), 'staff')$$, 'CR011', null, 'the last owner cannot be demoted');
select throws_ok($$select remove_member((select member_m from fx))$$, 'CR011', null, 'the last owner cannot be removed');
select throws_ok($$select set_member_role((select member_sa from fx), 'boss')$$, '22023', null, 'an unknown role is refused');

do $$ begin perform pg_temp.as((select sa from fx)); end $$;

select throws_ok($$select set_member_role((select member_s0 from fx), 'admin')$$, 'CR007', null, 'staff cannot manage the team');
select throws_ok($$select set_client_assignments((select member_s0 from fx), array[(select a from fx)])$$, 'CR007', null, 'staff cannot assign clients');
select throws_ok($$select remove_member((select member_s0 from fx))$$, 'CR007', null, 'staff cannot remove a member');

do $$ begin
  perform pg_temp.as((select m from fx));
  perform set_config('request.jwt.claims', json_build_object('sub', (select m from fx), 'session_id', (select m from fx), 'aal', 'aal1')::text, true);
end $$;

select throws_ok($$select set_member_role((select member_s0 from fx), 'admin')$$, 'CR007', null, 'an owner without MFA cannot manage the team');

do $$ begin perform pg_temp.as((select m2 from fx)); end $$;

select throws_ok($$select set_member_role((select member_sa from fx), 'admin')$$, 'CR007', null, 'the owner of another agency cannot change a role here');
select throws_ok($$select remove_member((select member_s0 from fx))$$, 'CR007', null, 'the owner of another agency cannot remove a member here');

-- ---------------------------------------------------------------- assignments change only the difference (A13)
do $$ begin perform pg_temp.as((select d from fx)); end $$;

select lives_ok($$select set_client_assignments((select member_sa from fx), array[(select a from fx), (select b from fx)])$$, 'an admin adds B to SA''s clients');
select is((select id from client_assignments where user_id = (select sa from fx) and client_id = (select a from fx)), (select sa_a from fx), 'an unchanged assignment keeps its row');
select lives_ok($$select set_client_assignments((select member_sa from fx), array[(select b from fx)])$$, 'an admin removes A from SA''s clients');
select is(pg_temp.assigned((select sa from fx)), array[(select b from fx)], 'set_client_assignments replaces the set');
select is(
  (select array_agg(after -> 'client_ids' order by id) from audit_log where action = 'member.assignments_changed'),
  array[(select jsonb_agg(x order by x) from fx, unnest(array[a, b]) x), jsonb_build_array((select b from fx))],
  'one member.assignments_changed row per call, holding the new set in id order');
select is(
  pg_temp.new_audit_rows($$select set_client_assignments((select member_sa from fx), array[(select b from fx), (select b from fx)])$$), 0,
  'an unchanged set writes no member.assignments_changed row');

-- The team functions lock the agency row (one team change per agency at a time) for no key update, not for update: every audit_log
-- insert (and every client or member insert) takes a key-share lock on that row through its foreign key, which for update would make
-- wait. Another session cannot see this file's uncommitted fixtures, so the lock mode is read instead (pgrowlocks, superuser).
reset role;
select is(
  (select l.modes @> array['For No Key Update'] and not l.modes @> array['For Update']
   from fx, agencies a, extensions.pgrowlocks('public.agencies') l
   where a.id = fx.agency1 and l.locked_row = a.ctid),
  true, 'the agency row is locked for no key update, which an audit_log insert''s key-share lock does not wait for');
do $$ begin perform pg_temp.as((select d from fx)); end $$;
select throws_ok($$select set_client_assignments((select member_d from fx), array[(select a from fx)])$$, '22023', null, 'admins are not assigned');
select throws_ok(
  $$select set_client_assignments((select member_sa from fx), array[(select c from fx)])$$,
  '23503', null, 'a client of another agency is refused');

-- Promotion clears the rows (owners and admins reach every client); a demotion assigns exactly the given clients.
select lives_ok($$select set_member_role((select member_sa from fx), 'admin')$$, 'an admin promotes staff to admin');
select is(pg_temp.assigned((select sa from fx)), '{}'::bigint[], 'a promoted member keeps no assignment');
select lives_ok($$select set_member_role((select member_sa from fx), 'staff', array[(select a from fx)])$$, 'an admin moves an admin back to staff with client A');
select is(
  (select role || '|' || array_to_string(pg_temp.assigned(user_id), ',') from agency_members where id = (select member_sa from fx)),
  'staff|' || (select a from fx),
  'the demoted member is staff on exactly the given clients');
select is(
  (select (before ->> 'role') || '>' || (after ->> 'role') || '|' || actor_user_id from audit_log where action = 'member.role_changed' order by id desc limit 1),
  'admin>staff|' || (select d from fx),
  'a role change writes member.role_changed with both roles and the actor');

-- An unchanged role is refused (ruling TR7): assignment edits go through set_client_assignments, so the rows (and what cascades from
-- them) survive.
reset role;
create temp table sa_rows as select id, client_id from client_assignments where user_id = (select sa from fx);
do $$ begin perform pg_temp.as((select d from fx)); end $$;
select throws_ok(
  $$select set_member_role((select member_sa from fx), 'staff', array[(select b from fx)])$$,
  '22023', 'The role is already staff.', 'an unchanged role is refused');
reset role;
select set_eq(
  $$select id, client_id from client_assignments where user_id = (select sa from fx)$$, $$select id, client_id from sa_rows$$,
  'the refused call keeps the assignments and their row ids');
do $$ begin perform pg_temp.as((select d from fx)); end $$;

select lives_ok($$select remove_member((select member_s0 from fx))$$, 'an admin removes staff');
select is(
  (select (before ->> 'role') || '|' || object_id from audit_log where action = 'member.removed'),
  'staff|' || (select member_s0 from fx),
  'removing a member writes member.removed');

-- ---------------------------------------------------------------- add_agency_member (service_role only, A14)
select throws_ok(
  $$select add_agency_member((select agency1 from fx), (select o from fx), 'staff', '{}', (select m from fx))$$,
  '42501', null, 'authenticated cannot call add_agency_member');

reset role;
set local role service_role;

select throws_ok($$select add_agency_member((select agency1 from fx), (select o from fx), 'owner', '{}', (select d from fx))$$, 'CR012', null, 'an admin actor cannot add an owner');
select throws_ok($$select add_agency_member((select agency1 from fx), (select o from fx), 'staff', '{}', (select sa from fx))$$, 'CR007', null, 'a staff actor cannot add a member');
select throws_ok($$select add_agency_member((select agency1 from fx), (select o from fx), 'admin', array[(select a from fx)], (select m from fx))$$, '22023', null, 'owners and admins get no client list');
select throws_ok($$select add_agency_member((select agency1 from fx), (select o from fx), 'staff', array[(select c from fx)], (select m from fx))$$, '23503', null, 'a client of another agency rolls back the membership');
select is((select count(*) from agency_members where user_id = (select o from fx)), 0::bigint, 'nothing is kept after the rollback');
select ok((select add_agency_member((select agency1 from fx), (select o from fx), 'staff', array[(select a from fx)], (select m from fx))) > 0, 'an owner adds staff with a client');
select is(
  (select array_to_string(pg_temp.assigned(f.o), ',') || '|' || l.actor_user_id || '|' || (l.after ->> 'role')
   from fx f, audit_log l where l.action = 'member.invited'),
  (select a || '|' || m || '|staff' from fx),
  'the member, their assignment and member.invited (with the actor) land together');
select throws_ok($$select add_agency_member((select agency1 from fx), (select o from fx), 'staff', '{}', null)$$, '23505', null, 'an existing member is refused with 23505');

-- ---------------------------------------------------------------- ghl_connection_save (service_role, A15)
select lives_ok($$select ghl_connection_save((select a from fx), 'loc-a', 'tok-secret', (select d from fx))$$, 'the service role saves a connection for an actor');
reset role;

select ok((select after::text from audit_log where action = 'ghl.connection_saved') !~ 'tok-secret', 'ghl.connection_saved never holds the token');
select is((select actor_user_id from audit_log where action = 'ghl.connection_saved'), (select d from fx), 'ghl.connection_saved records p_actor');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.audit(bigint,bigint,text,text,text,jsonb,jsonb,uuid)', 'private.audit_settings()',
                             'private.lock_team_member(bigint)', 'private.member_client_ids(bigint,uuid)',
                             'private.replace_assignments(bigint,uuid,bigint[])', 'private.audit_agency_offer()']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array_fill(false, array[18]), 'the audit functions and the team helpers are executable by no API role');

-- ---------------------------------------------------------------- a second owner (M promotes D, then O)
do $$ begin perform pg_temp.as((select m from fx)); end $$;

select lives_ok($$select set_member_role((select member_d from fx), 'owner')$$, 'an owner makes an admin an owner');
select lives_ok($$select set_member_role((select member_d from fx), 'admin')$$, 'an owner demotes an owner while a second owner exists');
select lives_ok(
  $$select set_member_role((select id from agency_members where user_id = (select o from fx)), 'owner')$$, 'an owner makes staff an owner');
select lives_ok(
  $$select remove_member((select id from agency_members where user_id = (select o from fx)))$$, 'an owner removes an owner while a second owner exists');
select is(
  (select string_agg(role, ',' order by role) from agency_members where agency_id = (select agency1 from fx) and role in ('owner', 'admin')),
  'admin,owner', 'D is an admin again, O is gone and M is still the owner');

-- ---------------------------------------------------------------- deletes (after every test that uses B)
reset role; -- as the client-purge job deletes a client: the database owner (EN101: no member deletes a client row)

select is(pg_temp.new_audit_rows($$delete from clients where id = (select b from fx)$$), 1, 'client delete writes one client.deleted, no cascaded rows');

-- superuser, last (PF2): the cascade reaches the trigger after the agency is gone
reset role;

select lives_ok($$delete from agencies where id = (select agency2 from fx)$$, 'deleting an agency raises nothing');
select is((select count(*) from audit_log where agency_id = (select agency2 from fx)), 0::bigint, 'and leaves no audit row for it');

select * from finish();
rollback;
