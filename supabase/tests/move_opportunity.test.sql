begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(34);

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
-- M  = staff of agency 1, assigned to A (a non-admin must be able to move deals)   M2 = owner of agency 2
-- Client A (agency 1): pipeline sales (new, quoted, won, lost) and pipeline service (booked); one deal in sales/new.
-- Client C (agency 2): pipeline sales (new, won) and one deal in new.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name) select id, case name when 'agency-1' then 'A' else 'C' end from agencies where name in ('agency-1', 'agency-2');
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '11111111-1111-1111-1111-111111111111' from clients where name = 'A';
insert into pipelines (client_id, key, name)
  select c.id, v.k, v.k from clients c join (values ('A', 'sales'), ('A', 'service'), ('C', 'sales')) v (cn, k) on v.cn = c.name;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.k, v.kind, v.pos
  from pipelines p
  join clients c on c.id = p.client_id
  join (values
    ('A', 'sales', 'new', 'open', 0), ('A', 'sales', 'quoted', 'open', 1),
    ('A', 'sales', 'won', 'won', 2), ('A', 'sales', 'lost', 'lost', 3),
    ('A', 'service', 'booked', 'open', 0),
    ('C', 'sales', 'new', 'open', 0), ('C', 'sales', 'won', 'won', 1)) v (cn, pk, k, kind, pos) on v.cn = c.name and v.pk = p.key;
insert into contacts (client_id, first_name) select id, 'cA' from clients where name = 'A';
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, (select id from contacts), 'deal'
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id
  where p.client_id = (select id from clients where name = 'A') and p.key = 'sales' and s.key = 'new';
insert into opportunities (client_id, pipeline_id, stage_id, name)
  select p.client_id, p.id, s.id, 'deal C'
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id
  where p.client_id = (select id from clients where name = 'C') and s.key = 'new';

create temp table fx as
select
  (select id from opportunities where name = 'deal') as opp,
  (select id from opportunities where name = 'deal C') as opp_c,
  (select id from contacts) as contact,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients c on c.id = p.client_id
   where c.name = 'A' and p.key = 'sales' and s.key = 'new') as s_new,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients c on c.id = p.client_id
   where c.name = 'A' and p.key = 'sales' and s.key = 'quoted') as s_quoted,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients c on c.id = p.client_id
   where c.name = 'A' and p.key = 'sales' and s.key = 'won') as s_won,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients c on c.id = p.client_id
   where c.name = 'A' and p.key = 'sales' and s.key = 'lost') as s_lost,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients c on c.id = p.client_id
   where c.name = 'A' and p.key = 'service') as s_service,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients c on c.id = p.client_id
   where c.name = 'C' and s.key = 'new') as s_other_client,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients c on c.id = p.client_id
   where c.name = 'C' and s.key = 'won') as s_other_won;
grant select on fx to authenticated, anon;

-- ---------------------------------------------------------------- member M (staff, MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

-- won
select lives_ok($$select move_opportunity((select opp from fx), (select s_won from fx))$$, 'a member can move a deal to a won stage');
select is(
  (select array[stage_id::text, status] from opportunities where id = (select opp from fx)),
  (select array[s_won::text, 'won'] from fx), 'a won stage sets the stage and status won');
select is(
  (select closed_at from opportunities where id = (select opp from fx)), now(), 'a won stage sets closed_at');
select is(
  (select count(*) from activities where opportunity_id = (select opp from fx)), 1::bigint, 'the move wrote one activity');
select is(
  (select to_jsonb(a) - 'id' - 'created_at' - 'updated_at' from activities a where opportunity_id = (select opp from fx)),
  (select jsonb_build_object(
     'client_id', (select client_id from opportunities where id = opp),
     'contact_id', contact, 'opportunity_id', opp, 'type', 'stage_change',
     'actor_user_id', '11111111-1111-1111-1111-111111111111',
     'body', jsonb_build_object('from_stage_id', s_new, 'to_stage_id', s_won)) from fx),
  'the activity is a stage_change by the caller, on the deal and its contact, naming the from and to stages');

-- won to lost: still closed
select lives_ok($$select move_opportunity((select opp from fx), (select s_lost from fx))$$, 'a won deal can move to a lost stage');
select is(
  (select array[status, (closed_at is not null)::text] from opportunities where id = (select opp from fx)),
  array['lost', 'true'], 'a lost stage sets status lost and keeps the deal closed');

-- reopen
select lives_ok($$select move_opportunity((select opp from fx), (select s_quoted from fx))$$, 'a closed deal can move back to an open stage');
select is(
  (select array[stage_id::text, status, coalesce(closed_at::text, 'null')] from opportunities where id = (select opp from fx)),
  (select array[s_quoted::text, 'open', 'null'] from fx), 'an open stage sets status open and clears closed_at');
select is(
  (select array_agg(body order by id) from activities where opportunity_id = (select opp from fx)),
  (select array[
     jsonb_build_object('from_stage_id', s_new, 'to_stage_id', s_won),
     jsonb_build_object('from_stage_id', s_won, 'to_stage_id', s_lost),
     jsonb_build_object('from_stage_id', s_lost, 'to_stage_id', s_quoted)] from fx),
  'every move wrote its own activity, in order');

-- moving to the stage the deal is already in changes nothing and writes nothing
select lives_ok($$select move_opportunity((select opp from fx), (select s_quoted from fx))$$, 'moving to the current stage is allowed');
select is(
  (select count(*) from activities where opportunity_id = (select opp from fx)), 3::bigint, 'moving to the current stage writes no activity');
select lives_ok($$select move_opportunity((select opp from fx), (select s_won from fx))$$, 'back to won');
update opportunities set closed_at = '2000-01-01' where id = (select opp from fx);
select lives_ok($$select move_opportunity((select opp from fx), (select s_won from fx))$$, 'won to the same won stage');
select is(
  (select closed_at from opportunities where id = (select opp from fx)), '2000-01-01'::timestamptz,
  'moving to the current won stage keeps the original closed_at');
select is(
  (select count(*) from activities where opportunity_id = (select opp from fx)), 4::bigint, 'and writes no second activity');

-- guard rails
select throws_ok(
  $$select move_opportunity((select opp from fx), (select s_service from fx))$$, 'CR002',
  'stage does not belong to the opportunity''s pipeline', 'a stage of another pipeline raises');
select throws_ok(
  $$select move_opportunity((select opp from fx), (select s_other_client from fx))$$, 'CR002',
  'stage does not belong to the opportunity''s pipeline', 'a stage of another client raises');
select throws_ok(
  $$select move_opportunity((select opp from fx), null)$$, 'CR002',
  'stage does not belong to the opportunity''s pipeline', 'a null stage raises');
select throws_ok(
  $$select move_opportunity((select opp from fx), 0)$$, 'CR002',
  'stage does not belong to the opportunity''s pipeline', 'a stage that does not exist raises');
select is(
  (select array[stage_id::text, status] from opportunities where id = (select opp from fx)),
  (select array[s_won::text, 'won'] from fx), 'refused moves leave the deal as it was');
select is(
  (select count(*) from activities where opportunity_id = (select opp from fx)), 4::bigint, 'refused moves write no activity');
select throws_ok(
  $$select move_opportunity(0, (select s_won from fx))$$, 'CR001', 'opportunity not found', 'an opportunity that does not exist raises');
select throws_ok(
  $$select move_opportunity((select opp_c from fx), (select s_other_client from fx))$$, 'CR001', 'opportunity not found',
  'a deal of another agency is not found, even with its own stage');

-- ---------------------------------------------------------------- member of another agency
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;

select throws_ok(
  $$select move_opportunity((select opp from fx), (select s_quoted from fx))$$, 'CR001', 'opportunity not found',
  'a member of another agency cannot move the deal');
select lives_ok(
  $$select move_opportunity((select opp_c from fx), (select s_other_won from fx))$$, 'but can move their own agency''s deals');

reset role;
select is(
  (select array[stage_id::text, status] from opportunities where id = (select opp from fx)),
  (select array[s_won::text, 'won'] from fx), 'the other agency''s attempt left the deal as it was');
select is(
  (select count(*) from activities where opportunity_id = (select opp from fx)), 4::bigint,
  'the other agency''s attempt wrote no activity on the deal');

-- ---------------------------------------------------------------- no MFA, no login
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok(
  $$select move_opportunity((select opp from fx), (select s_quoted from fx))$$, 'CR001', 'opportunity not found',
  'moving a deal needs MFA');

reset role;
set local role anon;
select throws_ok(
  $$select move_opportunity((select opp from fx), (select s_quoted from fx))$$, '42501', null, 'anon cannot call it');

-- ---------------------------------------------------------------- catalog guards
reset role;

select is(
  (select array_agg(has_function_privilege(r.role, 'public.move_opportunity(bigint, bigint)', 'execute') order by r.role)
   from (values ('anon'), ('authenticated')) r (role)),
  array[false, true], 'move_opportunity is executable by authenticated only');
select is(
  (select count(*) from pg_proc
   where oid = 'public.move_opportunity(bigint, bigint)'::regprocedure
     and (prosecdef or proconfig is null or not proconfig @> array['search_path=""'])),
  0::bigint, 'move_opportunity is security invoker with an empty search_path');
select is(
  (select pg_get_function_result('public.move_opportunity(bigint, bigint)'::regprocedure)), 'void', 'move_opportunity returns void');
select is(
  (select count(*) from activities where opportunity_id = (select opp_c from fx)), 1::bigint,
  'the other agency''s own move wrote its activity');

select * from finish();
rollback;
