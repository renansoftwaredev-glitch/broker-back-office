begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(14);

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

-- F2-3 (funding F-2 spec §13): commission_record closes the late-payout task only when the total received reaches the expected amount,
-- or when nothing is expected. Fixtures (superuser, no user, so the row guard lets them in; rolled back at the end): agency 1, M its
-- owner (owners hold the money power); K Trifecta's own account (every module); lender Harbor; three deals, each with its open task
-- "Check the commission from Harbor arrived" and a commission pointing at it: "short", "full", "over" and "done" expect $2,400, "none"
-- states nothing; "done"'s task was already done by hand (fix round 1, EN877: "over" and "done").
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, pack_key, timezone, created_at) select id, 'K', 'funding', 'America/Chicago', now() - interval '1 day' from agencies;
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients;
insert into contacts (client_id, first_name) select id, 'Dana' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'closing', 'Closing', 1, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select s.client_id, s.pipeline_id, s.id, ct.id, v.n, '{"product": "Term loan"}'
  from pipeline_stages s join contacts ct on ct.client_id = s.client_id cross join (values ('short'), ('full'), ('none'), ('over'), ('done')) v (n);
insert into lenders (client_id, name, class, status) select id, 'Harbor', 'term', 'active' from clients;
insert into tasks (client_id, contact_id, opportunity_id, title) select client_id, contact_id, id, 'Check the commission from Harbor arrived' from opportunities;
insert into commissions (client_id, opportunity_id, lender_id, expected_cents, late_task_id)
  select o.client_id, o.id, l.id, case when o.name = 'none' then null else 240000 end, t.id
  from opportunities o join lenders l on l.client_id = o.client_id join tasks t on t.opportunity_id = o.id;
update tasks t set done_at = '2026-11-01 12:00:00+00' from opportunities o where o.id = t.opportunity_id and o.name = 'done';

create temp table fx as
select
  (select m.id from commissions m join opportunities o on o.id = m.opportunity_id where o.name = 'short') as short_c,
  (select m.id from commissions m join opportunities o on o.id = m.opportunity_id where o.name = 'full') as full_c,
  (select m.id from commissions m join opportunities o on o.id = m.opportunity_id where o.name = 'none') as none_c,
  (select m.id from commissions m join opportunities o on o.id = m.opportunity_id where o.name = 'over') as over_c,
  (select m.id from commissions m join opportunities o on o.id = m.opportunity_id where o.name = 'done') as done_c,
  (now() at time zone 'America/Chicago')::date as day;
grant select on fx to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- open(commission): its late-payout task is still to do (read as the superuser)
create function pg_temp.open(p_commission bigint) returns boolean language sql as $$
  select t.done_at is null from public.commissions m join public.tasks t on t.client_id = m.client_id and t.id = m.late_task_id where m.id = p_commission
$$;

-- ---------------------------------------------------------------- a short payout keeps the task open; a later full one closes it
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select commission_record(short_c, 180000, day) from fx$$, 'staff record $1,800 of the $2,400 expected');
reset role;
select is(pg_temp.open((select short_c from fx)), true, 'a short payout keeps the late-payout task open (HQ counts it as short)');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select commission_record(short_c, 240000, day) from fx$$, 'later, staff record the total received, $2,400');
reset role;
select is(pg_temp.open((select short_c from fx)), false, 'a later full payout closes it');

-- ---------------------------------------------------------------- a full payout closes it at once
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select commission_record(full_c, 240000, day) from fx$$, 'staff record the full $2,400');
reset role;
select is(pg_temp.open((select full_c from fx)), false, 'a full payout closes the late-payout task');

-- ---------------------------------------------------------------- more than expected closes it too (fix round 1, EN877)
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select commission_record(over_c, 250000, day) from fx$$, 'staff record $2,500 against the $2,400 expected');
reset role;
select is(pg_temp.open((select over_c from fx)), false, 'a payout above the expected amount closes the late-payout task');

-- ---------------------------------------------------------------- a short payout leaves a task already done as it was (fix round 1, EN877)
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select commission_record(done_c, 180000, day) from fx$$, 'staff record $1,800 on a commission whose task was already done');
reset role;
select is((select t.done_at from commissions m join tasks t on t.client_id = m.client_id and t.id = m.late_task_id where m.id = (select done_c from fx)),
  '2026-11-01 12:00:00+00'::timestamptz, 'a short payout leaves a task already done done, with its own done time');

-- ---------------------------------------------------------------- nothing expected: any payout closes it
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select commission_record(none_c, 100, day) from fx$$, 'staff record $1.00 on a commission that states no amount');
reset role;
select is(pg_temp.open((select none_c from fx)), false, 'with nothing expected, the payout closes the task');

-- ---------------------------------------------------------------- re-created with its mode, search_path and grants
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.commission_record(bigint, bigint, date)'::regprocedure),
  'commission_record stays a definer with an empty search_path');
select is((select array_agg(has_function_privilege(r, 'public.commission_record(bigint, bigint, date)', 'execute') order by r)
           from unnest(array['anon', 'authenticated']) r), array[false, true], '... callable by signed-in staff only');

select * from finish();
rollback;
