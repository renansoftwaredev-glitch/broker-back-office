begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(18);

-- Self-contained: these fixtures must be the only tenant data. The delete refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- C576 (EN899, EN900): no custom string past 5000 characters (CF001), on contacts, companies and deals. Fixtures (superuser; rolled back at the
-- end): agency 1, owner M, client A, one contact, company and deal.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name) select id, 'A' from agencies;
insert into companies (client_id, name) select id, 'Acme Heating' from clients;
insert into contacts (client_id, first_name, email) select id, 'Ann', 'ann@example.com' from clients;
insert into pipelines (client_id, key, name) select id, 'hvac', 'HVAC jobs' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, c.id, 'Furnace' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts c on c.client_id = p.client_id;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from contacts where first_name = 'Ann') as ca,
  (select id from companies where name = 'Acme Heating') as co,
  (select id from opportunities where name = 'Furnace') as op;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- as M: a long new value is refused, 5000 characters pass
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$insert into contacts (client_id, first_name, custom) select a, 'Bo', jsonb_build_object('note', repeat('x', 5001)) from fx$$,
  'CF001', 'A custom field value is longer than 5000 characters', 'a contact refuses a custom value of 5001 characters');
select lives_ok($$insert into contacts (client_id, first_name, custom) select a, 'Cy', jsonb_build_object('note', repeat('x', 5000)) from fx$$,
  'a contact takes 5000 characters');
-- EN900 item 5: code points, as validateCustom counts them; a family emoji (man, ZWJ, woman, ZWJ, girl) is 5 code points
select lives_ok($$insert into contacts (client_id, first_name, custom) select a, 'Di', jsonb_build_object('note', repeat(U&'\+01F468\200D\+01F469\200D\+01F467', 1000)) from fx$$,
  'code points are counted, not bytes: 1000 family emoji are 5000 and pass');
select throws_ok($$insert into contacts (client_id, first_name, custom) select a, 'Dot', jsonb_build_object('note', repeat(U&'\+01F468\200D\+01F469\200D\+01F467', 1000) || 'a') from fx$$,
  'CF001', null, 'and one more code point is refused');
select throws_ok($$insert into companies (client_id, name, custom) select a, 'Bolt', jsonb_build_object('notes', repeat('x', 5001)) from fx$$,
  'CF001', null, 'a company refuses one');
select throws_ok($$insert into opportunities (client_id, pipeline_id, stage_id, name, custom)
    select o.client_id, o.pipeline_id, o.stage_id, 'Boiler', jsonb_build_object('n', repeat('x', 5001)) from opportunities o, fx where o.id = fx.op$$,
  'CF001', null, 'a deal refuses one');
select throws_ok($$insert into contacts (client_id, first_name, custom) select a, 'Ed', jsonb_build_object('tags', jsonb_build_array('a', repeat('x', 5001))) from fx$$,
  'CF001', null, 'a string inside a list is measured too');
select throws_ok($$update contacts set custom = jsonb_build_object('note', repeat('x', 5001)) where id = (select ca from fx)$$,
  'CF001', null, 'a contact edited to hold one is refused');
select throws_ok($$update companies set custom = jsonb_build_object('note', repeat('x', 5001)) where id = (select co from fx)$$,
  'CF001', null, 'a company edited to hold one is refused');
select throws_ok($$update opportunities set custom = jsonb_build_object('note', repeat('x', 5001)) where id = (select op from fx)$$,
  'CF001', null, 'a deal edited to hold one is refused');

-- ---------------------------------------------------------------- a row that already holds a long value (hosted data from before C576)
reset role;
set local session_replication_role = replica;
update contacts set custom = jsonb_build_object('old', repeat('x', 6000)) where id = (select ca from fx);
set local session_replication_role = origin;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$update contacts set tags = '{vip}' where id = (select ca from fx)$$, 'a row that already holds one still takes an unrelated update');
select lives_ok($$update contacts set custom = custom || '{"j": "new value"}' where id = (select ca from fx)$$,
  'and a new short custom value next to it: only values that are new are measured');
select throws_ok($$update contacts set custom = custom || jsonb_build_object('k', repeat('y', 5001)) where id = (select ca from fx)$$,
  'CF001', null, 'a new long value next to the old one is still refused');
select throws_ok($$update contacts set custom = jsonb_build_object('old', repeat('x', 5999)) where id = (select ca from fx)$$,
  'CF001', null, 'the old value edited into another long value is refused');

-- ---------------------------------------------------------------- the sync worker (service role) is held to the same rule
reset role;
set local role service_role;
select throws_ok($$insert into contacts (client_id, first_name, custom) select a, 'Fay', jsonb_build_object('note', repeat('x', 5001)) from fx$$,
  'CF001', null, 'the service role is refused too');
reset role;

-- ---------------------------------------------------------------- the function
select is(
  (select array_agg(tgrelid::regclass::text order by tgrelid::regclass::text) from pg_trigger where tgname = 'reject_long_custom' and not tgisinternal),
  '{companies,contacts,opportunities}', 'the bound runs on contacts, companies and deals');
select ok(not (has_function_privilege('anon', 'private.reject_long_custom()', 'execute') or has_function_privilege('authenticated', 'private.reject_long_custom()', 'execute')
  or has_function_privilege('service_role', 'private.reject_long_custom()', 'execute')), 'no API role can call it');
select ok((select prosecdef from pg_proc where oid = 'private.reject_long_custom()'::regprocedure), 'the trigger function is a definer');

select * from finish();
rollback;
