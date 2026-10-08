begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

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

-- Fixtures (superuser; rolled back at the end).
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name) select id, n from agencies, (values ('A'), ('B')) v (n) where agencies.name = 'agency-1';
create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b;
grant select on fx to authenticated, anon, service_role;

insert into contacts (client_id, first_name, email, phone) values
  ((select a from fx), 'ann',      'Ann@X.com',        null),            -- c1
  ((select a from fx), 'ann2',     'ann@x.com',        '+15551230001'),  -- c2
  ((select a from fx), 'phone',    null,               '+15551230001'),  -- c3
  ((select a from fx), 'dot',      'john.doe@x.com',   null),            -- c4
  ((select a from fx), 'under',    'john_doe@x.com',   null),            -- c5
  ((select a from fx), 'pct',      '50%off@x.com',     null),            -- c6
  ((select a from fx), 'star',     'a*b@x.com',        null),            -- c7
  ((select b from fx), 'other',    'ann@x.com',        '+15551230001');  -- c8, another client
create temp table ids as select first_name as n, id from contacts;
grant select on ids to service_role;

-- ---------------------------------------------------------------- catalog
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'find_shared_contact'
     and not p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""']),
  1::bigint, 'find_shared_contact is security invoker, stable, with an empty search_path');
select is(
  (select array_agg(has_function_privilege(r.role, 'public.find_shared_contact(bigint,bigint,text,text)', 'execute') order by r.role)
   from (values ('anon'), ('authenticated'), ('service_role')) r (role)),
  array[false, false, true], 'only service_role can execute find_shared_contact');
select is(
  (select count(*) from pg_proc p
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
   where p.pronamespace = 'public'::regnamespace and p.proname = 'find_shared_contact' and x.grantee = 0),
  0::bigint, 'PUBLIC has no execute on find_shared_contact');

set local role authenticated;
select throws_ok($$select public.find_shared_contact(1, 0, 'a@x.com', null)$$, '42501', null, 'authenticated cannot call it');
reset role;
set local role anon;
select throws_ok($$select public.find_shared_contact(1, 0, 'a@x.com', null)$$, '42501', null, 'anon cannot call it');
reset role;

-- ---------------------------------------------------------------- behaviour (as the worker)
set local role service_role;
select is(public.find_shared_contact((select a from fx), (select id from ids where n = 'ann'), 'ann@x.com'), (select id from ids where n = 'ann2'),
  'the same email in another case is found');
select is(public.find_shared_contact((select a from fx), (select id from ids where n = 'ann2'), 'ANN@x.com'), (select id from ids where n = 'ann'),
  'the contact itself is never its own match');
select is(public.find_shared_contact((select a from fx), (select id from ids where n = 'ann'), '  Ann@X.com  '), (select id from ids where n = 'ann2'),
  'the email is trimmed');
select is(public.find_shared_contact((select a from fx), (select id from ids where n = 'phone'), null, '+15551230001'), (select id from ids where n = 'ann2'),
  'the same phone is found');
select is(public.find_shared_contact((select a from fx), 0, 'ann@x.com', '+15551230001'), (select id from ids where n = 'ann'),
  'with a match by email and one by phone, the lowest id comes back');
select is(public.find_shared_contact((select a from fx), (select id from ids where n = 'dot'), 'john.doe@x.com'), null,
  'no other contact with that email: null');
select is(public.find_shared_contact((select a from fx), (select id from ids where n = 'under'), 'John_Doe@x.com'), null,
  '_ is not a wildcard (john.doe does not match john_doe)');
select is(public.find_shared_contact((select a from fx), (select id from ids where n = 'pct'), '50%off@x.com'), null, '% is not a wildcard');
select is(public.find_shared_contact((select a from fx), (select id from ids where n = 'star'), 'a*b@x.com'), null, '* is not a wildcard');
select is(public.find_shared_contact((select a from fx), 0, null, null), null, 'nothing to compare: null');
select is(public.find_shared_contact((select a from fx), 0, '   ', ''), null, 'blank email and phone are not looked up');
select is(public.find_shared_contact((select b from fx), (select id from ids where n = 'other'), 'ann@x.com', '+15551230001'), null,
  'contacts of another client are not found');

reset role;
select * from finish();
rollback;
