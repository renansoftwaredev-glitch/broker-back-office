begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(19);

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

-- Task 96c: the find-anything palette's search (palette_search), a POST through rpc (ruling 48), under the member's row-level security.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day:
-- S = staff of agency 1, assigned to A only (not B)   M2 = owner of agency 2 (client C)
insert into auth.users (id, email) values
  ('44444444-4444-4444-4444-444444444444', 's@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'm2@example.test');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, last_name, email, phone)
  select c.id, v.f, v.l, v.e, v.p from clients c
  join (values
    ('A', 'Marcus', 'Lindqvist', 'marcus@example.com', '+13125550100'),
    ('A', 'Maria', 'Ortega', 'maria.ortega@example.com', null),
    ('A', 'Sam', 'O''Brien', 'sam_obrien@example.com', null),
    ('B', 'Mark', 'InB', null, null),
    ('C', 'Marco', 'InC', null, null)
  ) v (cl, f, l, e, p) on v.cl = c.name;
-- best match first (review M6): an exact first name, then a name that starts with the text, then one that only holds it
insert into contacts (client_id, first_name, last_name) select c.id, v.f, v.l from clients c
  join (values ('A', 'Mariana', 'Zed'), ('A', 'Belinda', 'Holds'), ('A', 'Lindy', 'Late'), ('A', 'Mari', 'Exact')) v (cl, f, l) on v.cl = c.name;
-- seven more Mar… contacts in A: the answer stops at 6
insert into contacts (client_id, first_name) select c.id, 'Marbulk' || g from clients c, generate_series(1, 7) g where c.name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Service and install' from clients where name in ('A', 'C');
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New Lead' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, name, value_cents)
  select p.client_id, p.id, s.id, v.n, v.v from pipelines p join pipeline_stages s on s.pipeline_id = p.id join clients c on c.id = p.client_id
  join (values ('A', 'Marcus web lead', 125000), ('A', 'Roof job', 0), ('C', 'Marco deal', 5)) v (cl, n, v) on v.cl = c.name;
insert into opportunities (client_id, pipeline_id, stage_id, name, value_cents)
  select p.client_id, p.id, s.id, v.n, 0 from (values ('Big roof'), ('Roofing later')) v (n), pipelines p join pipeline_stages s on s.pipeline_id = p.id join clients c on c.id = p.client_id where c.name = 'A';

create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c;
grant select on fx to authenticated, anon;

-- ---------------------------------------------------------------- catalog
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'palette_search'
     and not p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""']),
  1::bigint, 'palette_search is one function, security invoker, stable, with an empty search_path');
select is(
  (select array_agg(has_function_privilege(r.role, 'public.palette_search(text,bigint)', 'execute') order by r.role)
   from (values ('anon'), ('authenticated')) r (role)),
  array[false, true], 'authenticated may call it, anon may not');
select is(
  (select count(*) from pg_proc p
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
   where p.pronamespace = 'public'::regnamespace and p.proname = 'palette_search' and x.grantee = 0),
  0::bigint, 'PUBLIC has no execute on palette_search');

-- ---------------------------------------------------------------- staff S (assigned to A only, MFA done)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from public.palette_search('mar', (select a from fx)) where kind = 'contact'), 6::bigint,
  'at most 6 contacts come back');
select ok(exists (select 1 from public.palette_search('marcus', (select a from fx)) where kind = 'contact' and first_name = 'Marcus' and phone = '+13125550100'),
  'a contact by first name, with its phone');
select is((select array_agg(deal_name || ' · ' || pipeline_name || ' · ' || stage_name || ' · ' || value_cents) from public.palette_search('mar', (select a from fx)) where kind = 'deal'),
  array['Marcus web lead · Service and install · New Lead · 125000'], 'a deal by name, with its pipeline, stage and value');
select is((select first_name from public.palette_search('marcus lind', (select a from fx)) where kind = 'contact'), 'Marcus', '"first last" finds the contact');
select is((select first_name from public.palette_search('555-0100', (select a from fx)) where kind = 'contact'), 'Marcus', 'the phone''s digits find the contact');
select is((select first_name from public.palette_search('sam_o', (select a from fx)) where kind = 'contact'), 'Sam', '_ is matched as itself');
select is((select count(*) from public.palette_search('o_b', (select a from fx))), 0::bigint, '_ is not a wildcard');
select is((select count(*) from public.palette_search('   ', (select a from fx))), 0::bigint, 'blank text finds nothing');
select is((select array_agg(first_name) from public.palette_search('mari', (select a from fx)) where kind = 'contact'), array['Mari', 'Maria', 'Mariana'],
  'an exact name comes before one that starts with the text, whatever was added first');
select is((select array_agg(first_name) from public.palette_search('lind', (select a from fx)) where kind = 'contact'), array['Lindy', 'Marcus', 'Belinda'],
  'a name that starts with the text comes before one that only holds it');
select is((select array_agg(deal_name) from public.palette_search('roof', (select a from fx)) where kind = 'deal'), array['Roof job', 'Roofing later', 'Big roof'],
  'deals: the one whose name starts with the text first');
select is((select count(*) from public.palette_search('mar', (select b from fx))), 0::bigint, 'a client of the agency the staff member is not assigned to: nothing');
select is((select array_agg(distinct client_name) from public.palette_search('mar', null)), array['A'], 'every client: only the ones the member reaches');
select is((select count(*) from public.palette_search('marco', (select c from fx))), 0::bigint, 'another agency''s client: nothing');
reset role;

-- ---------------------------------------------------------------- owner M2 (agency 2)
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is((select array_agg(kind || ':' || coalesce(first_name, deal_name) order by kind) from public.palette_search('mar', null)),
  array['contact:Marco', 'deal:Marco deal'], 'every client of their own agency, contacts and deals, with the client named');
reset role;

-- ---------------------------------------------------------------- without MFA
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal1"}';
set local role authenticated;
select is((select count(*) from public.palette_search('mar', null)), 0::bigint, 'a session without MFA finds nothing');
reset role;

select * from finish();
rollback;
