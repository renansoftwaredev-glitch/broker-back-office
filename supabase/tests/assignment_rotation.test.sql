begin;
create extension if not exists pgtap with schema extensions;
select plan(40);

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

-- Round-robin and weighted owner assignment (Task 68). Fixtures (superuser; rolled back at the end): agency 1 with M (owner), D (admin),
-- S (staff assigned to A) and S0 (staff with no assignment); agency 2 with M2, owner of client C. Client A, back-dated one day: contacts
-- k1 and k3 with no owner, k2 owned by D, k4 owned by S0 (who does not reach A), deal d of k1, deal d2 of k3 (deleted by a test); each run has a published workflow of its own that is on. pg_temp.picks(n, users, weights) calls
-- engine_pick_owner n times with a fresh split and returns the count per person, sorted; pg_temp.picks_in_order the people in order.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'm2@example.test'),
  ('44444444-4444-4444-4444-444444444444', 's@example.test'),
  ('55555555-5555-5555-5555-555555555555', 'd@example.test'),
  ('77777777-7777-7777-7777-777777777777', 's0@example.test');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

-- fixture records start nothing: engine.bulk is on while they are made
set local engine.bulk = on;
insert into contacts (client_id, first_name, owner_user_id)
  select c.id, v.n, v.o::uuid
  from clients c cross join (values ('k1', null), ('k2', '55555555-5555-5555-5555-555555555555'), ('k3', null),
                                 ('k4', '77777777-7777-7777-7777-777777777777')) v (n, o)
  where c.name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Deals' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'new', 'New', 0, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, 'deal-' || right(k.first_name, 1) from pipeline_stages s join contacts k on k.first_name in ('k1', 'k3');
set local engine.bulk = off;

create temp table who (u uuid primary key, name text not null);
insert into who values
  ('11111111-1111-1111-1111-111111111111', 'M'), ('22222222-2222-2222-2222-222222222222', 'M2'), ('44444444-4444-4444-4444-444444444444', 'S'),
  ('55555555-5555-5555-5555-555555555555', 'D'), ('77777777-7777-7777-7777-777777777777', 'S0');
create function pg_temp.u(p_name text) returns uuid language sql as $$ select u from who where name = p_name $$;

-- a published workflow that is on, and a live run of it at a node (visit 1), leased as engine_claim leases one
create function pg_temp.wf() returns bigint language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'A');
  v_def jsonb := '{"schema": 1, "settings": {}, "goals": [], "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "nodes": [{"id": "n_step01", "type": "exit"}]}';
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, 'w-' || gen_random_uuid(), v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, trigger_kinds = '{manual}' where id = v_w;
  return v_w;
end $$;
create function pg_temp.run(p_workflow bigint, p_contact bigint, p_subject_type text, p_subject_id bigint, p_node text) returns bigint
language sql as $$
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at)
  select w.client_id, w.id, w.current_version_id, p_contact, p_subject_type, p_subject_id, p_node, 1, now() from workflows w where w.id = p_workflow
  returning id;
$$;
create function pg_temp.lease(p_run bigint) returns timestamptz language sql as $$
  update enrollments set locked_until = clock_timestamp() + interval '120 seconds' where id = p_run returning locked_until;
$$;
create function pg_temp.at(p_run bigint, p_node text, p_visit int) returns void language sql as $$
  update enrollments set status = 'active', node_id = p_node, visit_no = p_visit, error_code = null, ended_at = null where id = p_run;
$$;
-- engine_apply at the run's own node and visit, on a fresh lease
create function pg_temp.apply(p_run bigint, p_effect jsonb) returns jsonb language plpgsql as $$
declare
  r enrollments;
begin
  select * into r from enrollments where id = p_run;
  return engine_apply(r.client_id, r.id, pg_temp.lease(r.id), r.node_id, r.visit_no, p_effect, '{"node_id": "n_next01"}');
end $$;
-- an owner_rotate effect over the named people, each with share 1
create function pg_temp.rotate(p_names text[], p_only boolean default true) returns jsonb language sql as $$
  select jsonb_build_object('kind', 'owner_rotate', 'only_unassigned', p_only,
                            'users', jsonb_agg(jsonb_build_object('user_id', pg_temp.u(n), 'weight', 1) order by i))
  from unnest(p_names) with ordinality as x (n, i);
$$;
-- a run's split at a node: '<workflow id>:<node id>'
create function pg_temp.split(p_run bigint, p_node text) returns text language sql as $$
  select workflow_id || ':' || p_node from enrollments where id = p_run;
$$;
-- the counts of one split, by name: 'D:0,M:1'
create function pg_temp.counts(p_key text) returns text language sql as $$
  select coalesce(string_agg(w.name || ':' || r.assigned, ',' order by w.name), '')
  from private.assignment_rotations r join who w on w.u = r.user_id where r.rotation_key = p_key;
$$;

-- n picks of one split, in order
create function pg_temp.pick_n(p_key text, p_n int, p_users uuid[], p_weights int[]) returns uuid[] language plpgsql as $$
declare
  v_got uuid[] := '{}';
begin
  for i in 1 .. p_n loop
    v_got := v_got || engine_pick_owner((select id from clients where name = 'A'), p_key, p_users, p_weights);
  end loop;
  return v_got;
end $$;
create function pg_temp.picks_in_order(p_n int, p_users uuid[], p_weights int[]) returns uuid[] language sql as $$
  select pg_temp.pick_n(gen_random_uuid()::text, p_n, p_users, p_weights);
$$;
-- p_n picks of one split whose share list flips between 1:1 and 100:1 (M, D) every p_every picks, in order (EN68c)
create function pg_temp.alternate(p_key text, p_n int, p_every int) returns uuid[] language plpgsql as $$
declare
  v_got uuid[] := '{}';
begin
  for i in 0 .. p_n - 1 loop
    v_got := v_got || engine_pick_owner((select id from clients where name = 'A'), p_key, array[pg_temp.u('M'), pg_temp.u('D')],
                                        case when (i / p_every) % 2 = 0 then array[1, 1] else array[100, 1] end);
  end loop;
  return v_got;
end $$;
-- the longest run of one person picked again and again
create function pg_temp.longest_run(p_picks uuid[]) returns int language plpgsql as $$
declare
  v_best int := 0;
  v_run int := 0;
begin
  for i in 1 .. coalesce(cardinality(p_picks), 0) loop
    v_run := case when i > 1 and p_picks[i] is not distinct from p_picks[i - 1] then v_run + 1 else 1 end;
    v_best := greatest(v_best, v_run);
  end loop;
  return v_best;
end $$;
create function pg_temp.picks(p_n int, p_users uuid[], p_weights int[]) returns text language sql as $$
  select string_agg(w.name || ':' || x.n, ',' order by w.name)
  from (select u, count(*) as n from unnest(pg_temp.picks_in_order(p_n, p_users, p_weights)) as u group by u) x
  join who w on w.u = x.u;
$$;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from contacts where first_name = 'k1') as k1,
  (select id from contacts where first_name = 'k2') as k2,
  (select id from contacts where first_name = 'k3') as k3,
  (select id from contacts where first_name = 'k4') as k4,
  (select id from opportunities where name = 'deal-1') as d,
  (select id from opportunities where name = 'deal-3') as d2;
alter table fx add column r1 bigint, add column r2 bigint, add column r3 bigint, add column r4 bigint, add column r5 bigint, add column r6 bigint,
  add column r7 bigint, add column r8 bigint;
update fx set
  r1 = pg_temp.run(pg_temp.wf(), k1, 'contact', k1, 'n_own01'),
  r2 = pg_temp.run(pg_temp.wf(), k2, 'contact', k2, 'n_own02'),
  r3 = pg_temp.run(pg_temp.wf(), k3, 'contact', k3, 'n_own03'),
  r4 = pg_temp.run(pg_temp.wf(), k2, 'contact', k2, 'n_own04'),
  r5 = pg_temp.run(pg_temp.wf(), k1, 'opportunity', d, 'n_own05'),
  r6 = pg_temp.run(pg_temp.wf(), k1, 'contact', k1, 'n_own06'),
  r7 = pg_temp.run(pg_temp.wf(), k4, 'contact', k4, 'n_own07'),
  r8 = pg_temp.run(pg_temp.wf(), k3, 'opportunity', d2, 'n_own08');
grant select on fx, who to service_role, authenticated;

-- ---------------------------------------------------------------- the pick (as the engine calls it)
set local role service_role;
select is(pg_temp.picks(7, array[pg_temp.u('M'), pg_temp.u('D')], array[5, 2]), 'D:2,M:5', 'weights 5:2 give 5 and 2 over 7 picks');
select is(pg_temp.picks_in_order(4, array[pg_temp.u('M'), pg_temp.u('S')], array[1, 1]), array[pg_temp.u('M'), pg_temp.u('S'), pg_temp.u('M'), pg_temp.u('S')],
  'an equal split alternates');
select is(engine_pick_owner((select a from fx), 'w:n2', array[pg_temp.u('S0')], array[1]), null, 'a member who cannot reach the client is never picked');
select is(pg_temp.picks_in_order(2, array[pg_temp.u('M2'), pg_temp.u('D')], array[1, 1]), array[pg_temp.u('D'), pg_temp.u('D')],
  'another agency''s owner is never picked');
select is(pg_temp.picks(9, array[pg_temp.u('M'), pg_temp.u('D'), pg_temp.u('S')], array[2, 1, 6]), 'D:1,M:2,S:6', 'three people at 2:1:6 get 2, 1 and 6 of 9');

-- a member who stops reaching the client is skipped from then on, and keeps the count they had
select is(array[engine_pick_owner((select a from fx), 'w:rm', array[pg_temp.u('M'), pg_temp.u('S')], array[1, 1]),
                engine_pick_owner((select a from fx), 'w:rm', array[pg_temp.u('M'), pg_temp.u('S')], array[1, 1])],
  array[pg_temp.u('M'), pg_temp.u('S')], 'the split starts in the order of the step''s list');
reset role;
delete from client_assignments where user_id = pg_temp.u('S');
set local role service_role;
select is(array[engine_pick_owner((select a from fx), 'w:rm', array[pg_temp.u('M'), pg_temp.u('S')], array[1, 1]),
                engine_pick_owner((select a from fx), 'w:rm', array[pg_temp.u('M'), pg_temp.u('S')], array[1, 1])],
  array[pg_temp.u('M'), pg_temp.u('M')], 'staff unassigned from the client are no longer picked');
reset role;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, pg_temp.u('S') from clients where name = 'A';
set local role service_role;
select is(pg_temp.pick_n('w:rm', 2, array[pg_temp.u('M'), pg_temp.u('S')], array[1, 1]), array[pg_temp.u('M'), pg_temp.u('S')],
  'assigned again, they take turns at once: no catching up, no waiting');
reset role;

-- nobody left: no pick and no counter for anyone
set local role service_role;
select is(engine_pick_owner((select a from fx), 'w:none', array[pg_temp.u('S0'), pg_temp.u('M2')], array[1, 1]), null, 'nobody who reaches the client: no one is picked');
reset role;
select is(pg_temp.counts('w:none'), '', 'and no counter is made for them');

-- a person taken off the step's list keeps their count and is not picked; a person added joins level with the others (EN68b)
set local role service_role;
select is(array[engine_pick_owner((select a from fx), 'w:list', array[pg_temp.u('M'), pg_temp.u('D')], array[1, 1]),
                engine_pick_owner((select a from fx), 'w:list', array[pg_temp.u('M'), pg_temp.u('D')], array[1, 1]),
                engine_pick_owner((select a from fx), 'w:list', array[pg_temp.u('D'), pg_temp.u('S')], array[1, 1]),
                engine_pick_owner((select a from fx), 'w:list', array[pg_temp.u('D'), pg_temp.u('S')], array[1, 1])],
  array[pg_temp.u('M'), pg_temp.u('D'), pg_temp.u('S'), pg_temp.u('D')], 'a person taken off the list is not picked');
reset role;
set local role service_role;
select is(pg_temp.pick_n('w:list', 3, array[pg_temp.u('M'), pg_temp.u('D'), pg_temp.u('S')], array[1, 1, 1]), array[pg_temp.u('S'), pg_temp.u('M'), pg_temp.u('D')],
  'put back on the list, they take turns with the others at once');
reset role;

-- EN68b: a share change, a newcomer and a person coming back take no long run of picks
set local role service_role;
select pg_temp.pick_n('w:share', 600, array[pg_temp.u('M'), pg_temp.u('D')], array[1, 1]);
select cmp_ok(pg_temp.longest_run(pg_temp.pick_n('w:share', 30, array[pg_temp.u('M'), pg_temp.u('D')], array[2, 1])), '<=', 3,
  'after 300 each at 1:1, a change to 2:1 gives no one more than 3 in a row');
select pg_temp.pick_n('w:new', 20, array[pg_temp.u('M'), pg_temp.u('D')], array[1, 1]);
select is(pg_temp.longest_run(pg_temp.pick_n('w:new', 9, array[pg_temp.u('M'), pg_temp.u('D'), pg_temp.u('S')], array[1, 1, 1])), 1,
  'a newcomer to a split of 10 each takes turns at once: no one gets two in a row');
select pg_temp.pick_n('w:back', 9, array[pg_temp.u('M'), pg_temp.u('S'), pg_temp.u('D')], array[1, 1, 1]);
reset role;
delete from client_assignments where user_id = pg_temp.u('S');
set local role service_role;
select pg_temp.pick_n('w:back', 100, array[pg_temp.u('M'), pg_temp.u('S'), pg_temp.u('D')], array[1, 1, 1]);
reset role;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, pg_temp.u('S') from clients where name = 'A';
set local role service_role;
select is(pg_temp.longest_run(pg_temp.pick_n('w:back', 9, array[pg_temp.u('M'), pg_temp.u('S'), pg_temp.u('D')], array[1, 1, 1])), 1,
  'a person who comes back after 100 picks takes turns at once, not a run of the picks they missed');
reset role;

-- EN68c: two share lists alternating on one split (an old version's runs beside the new one's) never overflow and stay small; in each
-- stretch of 1:1 picks the two take turns evenly
set local role service_role;
select lives_ok($$select pg_temp.alternate('w:flip', 200, 1)$$, 'a split whose shares flip between 1:1 and 100:1 on every pick raises no error over 200 picks');
reset role;
select ok((select max(assigned) <= 200 from private.assignment_rotations where rotation_key = 'w:flip'), 'and its counters stay small');
set local role service_role;
select is((with p as (select pg_temp.alternate('w:phase', 200, 10) as picks)
           select array_agg(distinct x.n order by x.n)
           from (select count(*) filter (where y.u = pg_temp.u('M')) as n
                 from p, unnest(p.picks) with ordinality as y (u, i)
                 where ((y.i - 1) / 10) % 2 = 0
                 group by (y.i - 1) / 10) x),
  array[5]::bigint[], 'every stretch of 10 picks at 1:1 gives each of the two 5, whatever came between');
reset role;

-- what the function refuses
set local role service_role;
select throws_ok($$select engine_pick_owner((select a from fx), 'w:bad', array[pg_temp.u('M'), pg_temp.u('D')], array[1])$$, '22023', null,
  'a share is needed for every person');
select throws_ok($$select engine_pick_owner((select a from fx), 'w:bad', array[pg_temp.u('M'), pg_temp.u('D')], array[0, 101])$$, '22023', null,
  'shares run from 1 to 100');
select throws_ok($$select engine_pick_owner((select a from fx), 'w:bad', array[pg_temp.u('M'), pg_temp.u('M')], array[1, 1])$$, '22023', null,
  'a person is in the list once');
select throws_ok($$select engine_pick_owner((select a from fx), 'w:bad', (select array_agg(gen_random_uuid()) from generate_series(1, 21)),
                                            (select array_agg(1) from generate_series(1, 21)))$$, '22023', null, 'at most 20 people');
select throws_ok($$select engine_pick_owner((select a from fx), '', array[pg_temp.u('M')], array[1])$$, '22023', null, 'a split needs its key');
reset role;

-- grants
select ok(not has_function_privilege('authenticated', 'public.engine_pick_owner(bigint,text,uuid[],integer[])', 'execute'), 'only the service role picks');
select is((select row(has_function_privilege('service_role', p.oid, 'execute'), has_function_privilege('anon', p.oid, 'execute'), p.prosecdef,
                      p.proowner = 'postgres'::regrole, p.proconfig = array['search_path=""'])::text
           from pg_proc p where p.oid = 'public.engine_pick_owner(bigint,text,uuid[],integer[])'::regprocedure),
  '(t,f,t,t,t)', 'the service role may pick; it is a postgres-owned definer with an empty search_path');
select ok(not has_table_privilege('service_role', 'private.assignment_rotations', 'select')
          and not has_table_privilege('authenticated', 'private.assignment_rotations', 'select')
          and not has_table_privilege('anon', 'private.assignment_rotations', 'select'), 'no API role reads or writes the counters');

-- ---------------------------------------------------------------- the step: pick and owner write in one engine_apply, under the run's lease
select pg_temp.apply((select r1 from fx), pg_temp.rotate(array['M', 'D']));
select is((select owner_user_id from contacts where id = (select k1 from fx)), pg_temp.u('M'), 'a rotate step makes the next person of the split the owner');
select is(pg_temp.counts(pg_temp.split((select r1 from fx), 'n_own01')), 'D:0,M:1', 'the split is kept per workflow and step');
-- the same step key again (a retry): the effect is not applied twice
select pg_temp.at((select r1 from fx), 'n_own01', 1);
select is((pg_temp.apply((select r1 from fx), pg_temp.rotate(array['M', 'D'])) ->> 'repeat') || ':' || pg_temp.counts(pg_temp.split((select r1 from fx), 'n_own01'))
            || ':' || (select name from who where u = (select owner_user_id from contacts where id = (select k1 from fx))),
  'true:D:0,M:1:M', 'a retried step re-uses the first pick and the counter moved once');

-- a step that fails after its pick (the owner write is refused for a moment) takes the pick back with it
create function public.test_refuse_owner() returns trigger language plpgsql as $$
begin
  raise exception 'busy' using errcode = '40001';
end $$;
create trigger test_refuse_owner before update of owner_user_id on public.contacts for each row when (new.first_name = 'k3')
  execute function public.test_refuse_owner();
select throws_ok($$select pg_temp.apply((select r3 from fx), pg_temp.rotate(array['M', 'D']))$$, '40001', null, 'a step whose owner write fails fails whole');
select is(pg_temp.counts(pg_temp.split((select r3 from fx), 'n_own03')), '', 'and leaves the split as it was');
drop trigger test_refuse_owner on public.contacts;
drop function public.test_refuse_owner();
select pg_temp.apply((select r3 from fx), pg_temp.rotate(array['M', 'D']));
select is(pg_temp.counts(pg_temp.split((select r3 from fx), 'n_own03')) || ':' || (select name from who where u = (select owner_user_id from contacts where id = (select k3 from fx))),
  'D:0,M:1:M', 'the step tried again picks the same person, once');

-- only unassigned (the default) leaves a record that has an owner; off, it replaces the owner
select pg_temp.apply((select r2 from fx), pg_temp.rotate(array['M', 'S']));
select is((select (select name from who where u = c.owner_user_id) || ':' || pg_temp.counts(pg_temp.split((select r2 from fx), 'n_own02')) || ':' || e.detail::text
           from contacts c, enrollment_events e
           where c.id = (select k2 from fx) and e.enrollment_id = (select r2 from fx) and e.kind = 'step_done'),
  'D::{"kind": "owner_rotate", "skipped": "has_owner"}', 'only unassigned skips a contact that already has an owner, and picks no one');
select pg_temp.apply((select r4 from fx), pg_temp.rotate(array['M', 'S'], false));
select is((select name from who where u = (select owner_user_id from contacts where id = (select k2 from fx))), 'M', 'with it off, the owner is replaced');

-- a deal's run gives the deal its owner
select pg_temp.apply((select r5 from fx), pg_temp.rotate(array['S', 'M']));
select is((select name from who where u = (select owner_user_id from opportunities where id = (select d from fx))), 'S', 'a deal''s run makes the deal''s owner');

-- an owner who no longer reaches the client does not count: only unassigned gives the contact a new owner
select pg_temp.apply((select r7 from fx), pg_temp.rotate(array['M', 'D']));
select is((select name from who where u = (select owner_user_id from contacts where id = (select k4 from fx))), 'M', 'an owner who left the client counts as no owner');

-- a deal deleted while its run waited uses no turn
set local engine.bulk = on;
delete from opportunities where id = (select d2 from fx);
set local engine.bulk = off;
select throws_ok($$select pg_temp.apply((select r8 from fx), pg_temp.rotate(array['M', 'D'], false))$$, '23503', null, 'a run whose deal is gone is refused');
select is(pg_temp.counts(pg_temp.split((select r8 from fx), 'n_own08')), '', 'and uses no turn');

-- nobody in the step reaches the client: the step fails with EN002 and writes nothing
select throws_ok($$select pg_temp.apply((select r6 from fx), pg_temp.rotate(array['S0', 'M2'], false))$$, 'EN002', null, 'nobody left in the step fails it with EN002');
select is((select row(e.node_id, (select count(*) from step_runs s where s.enrollment_id = e.id))::text from enrollments e where e.id = (select r6 from fx)),
  '(n_own06,0)', 'and the step is not written');

select * from finish();
rollback;
