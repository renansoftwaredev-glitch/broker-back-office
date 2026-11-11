begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(25);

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

-- Fixtures (superuser; rolled back at the end). Clients A and A2 in agency 1, client C in agency 2.
-- M  = owner of agency 1   D = admin of agency 1   S = staff of agency 1
-- M2 = owner of agency 2   O = outsider, member of no agency
-- Billing rows: A (49700 cents a month) and C.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name)
  select a.id, v.n from agencies a
  join (values ('agency-1', 'A'), ('agency-1', 'A2'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
-- S reaches A and A2, so its refusals below test the role, not missing access
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name in ('A', 'A2');
insert into client_billing (client_id, monthly_fee_cents) select id, 49700 from clients where name = 'A';
insert into client_billing (client_id) select id from clients where name = 'C';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'A2') as a2,
  (select id from clients where name = 'C') as c;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 49700::bigint, 'owner reads the billing row');

-- ---------------------------------------------------------------- admin D
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;

select isnt_empty($$update client_billing set billing_status = 'past_due' where client_id = (select a from fx) returning client_id$$, 'admin updates billing');
select lives_ok($$insert into client_billing (client_id, monthly_fee_cents) select a2, 30000 from fx$$, 'admin adds billing for another client');

-- ---------------------------------------------------------------- staff S
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from client_billing), 0::bigint, 'staff reads no billing row');
select throws_ok($$insert into client_billing (client_id) select a2 from fx$$, '42501', null, 'staff cannot insert billing');
select is_empty($$update client_billing set monthly_fee_cents = 1 returning client_id$$, 'staff cannot update billing');

-- ---------------------------------------------------------------- owner M2 of the other agency
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;

select is((select array_agg(client_id) from client_billing), array[(select c from fx)], 'another agency''s owner sees only their own billing');
select throws_ok($$insert into client_billing (client_id) select a2 from fx$$, '42501', null, 'another agency cannot add billing to our client');
select is_empty($$update client_billing set monthly_fee_cents = 3 where client_id = (select a from fx) returning client_id$$, 'another agency cannot update our billing');
-- no delete grant, so the refusal is an error, not an empty result
select throws_ok($$delete from client_billing where client_id = (select a from fx)$$, '42501', null, 'another agency cannot delete our billing');

-- ---------------------------------------------------------------- owner M without MFA, outsider O
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;

select is((select count(*) from client_billing), 0::bigint, 'owner without MFA reads nothing');
select is_empty($$update client_billing set monthly_fee_cents = 2 where client_id = (select a from fx) returning client_id$$, 'owner without MFA cannot update billing');

reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from client_billing), 0::bigint, 'outsider reads nothing');

-- ---------------------------------------------------------------- owner M: the API never deletes, the checks hold, staff's update changed nothing
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select throws_ok($$delete from client_billing$$, '42501', null, 'no one deletes billing through the API');
select throws_ok($$update client_billing set billing_status = 'unpaid' where client_id = (select a from fx)$$, '23514', null, 'billing status is a Stripe word');
select throws_ok($$update client_billing set started_on = '2026-10-10', went_live_on = '2026-10-01' where client_id = (select a from fx)$$, '23514', null, 'go-live cannot be before the start');
select throws_ok($$update client_billing set monthly_fee_cents = -1 where client_id = (select a from fx)$$, '23514', null, 'the monthly fee cannot be negative');
select throws_ok($$update client_billing set setup_fee_cents = -1 where client_id = (select a from fx)$$, '23514', null, 'the setup fee cannot be negative');
select throws_ok($$update client_billing set term_months = 0 where client_id = (select a from fx)$$, '23514', null, 'the term is at least one month');
select throws_ok($$update client_billing set started_on = '2026-10-10', term_ends_on = '2026-10-01' where client_id = (select a from fx)$$, '23514', null, 'the term cannot end before the start');
select throws_ok($$update client_billing set notes = repeat('x', 2001) where client_id = (select a from fx)$$, '23514', null, 'notes stop at 2000 characters');
-- the update policy's with check: the owner cannot hand a billing row to a client outside their agency
select throws_ok($$update client_billing set client_id = (select c from fx) where client_id = (select a from fx)$$, '42501', null, 'owner cannot move a billing row to another agency''s client');
-- the refused writes above (staff 1, no MFA 2, other agency 3) each used a different fee, so any that got through shows here
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 49700::bigint, 'staff, no-MFA and other-agency updates left the fee unchanged');
select is((select count(*) from client_billing where client_id = (select a from fx)), 1::bigint, 'the other agency''s delete and the refused key move left the row in place');

-- ---------------------------------------------------------------- catalog
reset role;

select is((select array_agg(has_function_privilege(r, 'private.admin_client_ids()', 'execute') order by r) from unnest(array['anon', 'authenticated']) r), array[false, true], 'admin_client_ids is executable by authenticated only');

select * from finish();
rollback;
