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

-- The counts per path of an A/B split, by the path's id (Task 75, EN72). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S = staff of agency 1, assigned to A only   M2 = owner of agency 2. Clients A and B (agency 1; S does not reach B)
-- and C (agency 2).
-- Workflow w1 of A has a split n_split with runs k1..k5. Its branch lines: k1 took the path p_firstpath twice (a go back around the split),
-- k3 p_firstpath, k2 p_secondpath; k4 p_secondpath forty days ago (outside the 30 days); k5, a test run, p_firstpath. Also at n_split: a
-- branch line with no split mark and no path (an if/else's shape), a line with the mark but no path id (written before paths had ids), one
-- whose path is not an id, and one with a path id but no split mark. Another split n_split2 of w1: p_thirdpath once. An if/else n_if: a
-- line with no path. Workflow wb of B and workflow wc of C each have a split with one line.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select id, case name when 'agency-1' then 'A' else 'C' end, 'America/Chicago', now() - interval '1 day' from agencies;
-- a second client of agency 1, which S is not assigned to
insert into clients (agency_id, name, timezone, created_at)
  select id, 'B', 'America/Chicago', now() - interval '1 day' from agencies where name = 'agency-1';
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name)
  select c.id, v.n from clients c join (values ('A', 'k1'), ('A', 'k2'), ('A', 'k3'), ('A', 'k4'), ('A', 'k5'), ('B', 'kb'), ('C', 'kc')) v (c, n) on v.c = c.name;
insert into workflows (client_id, name, draft)
  select c.id, v.n, '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "nodes": []}'::jsonb
  from clients c join (values ('A', 'w1'), ('B', 'wb'), ('C', 'wc')) v (c, n) on v.c = c.name;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select client_id, id, 1, draft from workflows;
update workflows w set current_version_id = v.id from workflow_versions v where v.workflow_id = w.id;

insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, started_at, test)
  select w.client_id, w.id, case when x.test then null else w.current_version_id end, k.id, 'contact', k.id, 'completed', now() - interval '2 hours', x.test
  from workflows w
  join (values
    ('w1', 'k1', false), ('w1', 'k2', false), ('w1', 'k3', false), ('w1', 'k4', false), ('w1', 'k5', true), ('wb', 'kb', false), ('wc', 'kc', false)) x (wf, who, test)
    on x.wf = w.name
  join contacts k on k.first_name = x.who;

insert into enrollment_events (client_id, enrollment_id, workflow_id, version, node_id, kind, detail, created_at, test)
  select e.client_id, e.id, e.workflow_id, 1, x.node, 'branch', x.detail::jsonb, now() - x.ago, e.test
  from enrollments e
  join contacts k on k.id = e.contact_id
  join (values
    ('k1', 'n_split', '{"branch": 0, "path": "p_firstpath", "split": true}', interval '1 hour'),
    ('k1', 'n_split', '{"branch": 0, "path": "p_firstpath", "split": true}', interval '50 minutes'),
    ('k3', 'n_split', '{"branch": 0, "path": "p_firstpath", "split": true}', interval '1 hour'),
    ('k2', 'n_split', '{"branch": 1, "path": "p_secondpath", "split": true}', interval '1 hour'),
    ('k4', 'n_split', '{"branch": 1, "path": "p_secondpath", "split": true}', interval '40 days'),
    ('k5', 'n_split', '{"branch": 0, "path": "p_firstpath", "split": true}', interval '1 minute'),
    ('k2', 'n_split', '{"branch": 1}', interval '30 minutes'),
    ('k2', 'n_split', '{"branch": 1, "split": true}', interval '30 minutes'),
    ('k3', 'n_split', '{"branch": 0, "path": "Wendy", "split": true}', interval '30 minutes'),
    ('k3', 'n_split', '{"branch": 0, "path": "p_firstpath"}', interval '30 minutes'),
    ('k1', 'n_split2', '{"branch": 2, "path": "p_thirdpath", "split": true}', interval '1 hour'),
    ('k1', 'n_if', '{"branch": 0}', interval '1 hour'),
    ('kb', 'n_split', '{"branch": 0, "path": "p_bpathone1", "split": true}', interval '1 hour'),
    ('kc', 'n_split', '{"branch": 0, "path": "p_firstpath", "split": true}', interval '1 hour')) x (who, node, detail, ago) on x.who = k.first_name;

create temp table fx as
select (select id from workflows where name = 'w1') as w1, (select id from workflows where name = 'wb') as wb, (select id from workflows where name = 'wc') as wc;
grant select on fx to authenticated;

create function pg_temp.counts(p_workflow bigint, p_node text) returns text language sql as $$
  select coalesce(string_agg(row(s.path_id, s.runs)::text, ',' order by s.path_id), '')
  from public.workflow_split_counts(p_workflow, p_node) s
$$;
grant execute on function pg_temp.counts(bigint, text) to authenticated;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.counts((select w1 from fx), 'n_split'), '(p_firstpath,2),(p_secondpath,1)',
  'runs per path id over 30 days: a run that came round twice counts once; older lines, test runs, lines with no split mark or no path id and a path that is not an id are left out');
select is(pg_temp.counts((select w1 from fx), 'n_split2'), '(p_thirdpath,1)', 'each split on its own');
select is(pg_temp.counts((select w1 from fx), 'n_if'), '', 'an if/else is not a split');
select is(pg_temp.counts((select w1 from fx), 'n_nothing'), '', 'a step with no lines has none');
select is(pg_temp.counts((select wb from fx), 'n_split'), '(p_bpathone1,1)', 'the owner sees every client of the agency');

-- ---------------------------------------------------------------- staff S (assigned to A only)
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.counts((select w1 from fx), 'n_split'), '(p_firstpath,2),(p_secondpath,1)', 'staff assigned to the client see the same counts');
select is(pg_temp.counts((select wb from fx), 'n_split'), '', 'nothing of a client of their own agency that they are not assigned to');
select is(pg_temp.counts((select wc from fx), 'n_split'), '', 'nor of another agency');

-- ---------------------------------------------------------------- owner M2 of another agency, then M without MFA
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.counts((select w1 from fx), 'n_split'), '', 'another agency sees no counts');
select is(pg_temp.counts((select wc from fx), 'n_split'), '(p_firstpath,1)', 'and its own');

reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select is(pg_temp.counts((select w1 from fx), 'n_split'), '', 'an owner without MFA sees no counts');

-- ---------------------------------------------------------------- the function itself
reset role;
select is((select p.prosecdef::text || ':' || array_to_string(p.proconfig, ';') from pg_proc p where p.oid = 'public.workflow_split_counts(bigint, text)'::regprocedure),
  'false:search_path=""', 'it is security invoker with an empty search_path');
select ok(not has_function_privilege('anon', 'public.workflow_split_counts(bigint, text)', 'execute'), 'anon cannot call it');
select ok(has_function_privilege('authenticated', 'public.workflow_split_counts(bigint, text)', 'execute'), 'members can');

select * from finish();
rollback;
