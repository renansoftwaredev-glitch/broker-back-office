begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(20);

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

-- Engine Task 21's alerts against Delete client (merge of main 4, EN100 / EN103): a client in Deleted gets no alert about its
-- workflows, an alert client in Deleted sends none, agency_set_alert_client refuses it, and engine_owners_and_admins answers nothing for
-- it. Fixtures (superuser; rolled back at the end): M = owner of agency 1, D = admin of agency 1, M2 = owner of agency 2.
-- Clients A (agency 1's alert client) and B (agency 1), C (agency 2, its own alert client); back-dated one day (EF10).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'm2@example.test'),
  ('55555555-5555-5555-5555-555555555555', 'd@example.test');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/New_York', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
-- one workflow with a failed run in each client
insert into workflows (client_id, name, draft, enabled)
  select c.id, 'Broken ' || c.name, '{}', true from clients c;
insert into workflow_versions (client_id, workflow_id, version, definition) select client_id, id, 1, '{}' from workflows;
update workflows w set current_version_id = (select v.id from workflow_versions v where v.workflow_id = w.id);
insert into enrollments (client_id, workflow_id, version_id, subject_type, subject_id, status, error_code)
  select w.client_id, w.id, w.current_version_id, 'client', w.client_id, 'failed', 'NOT_BUILT' from workflows w;
update agencies a set alert_client_id = (select id from clients where name = 'A') where a.name = 'agency-1';
update agencies a set alert_client_id = (select id from clients where name = 'C') where a.name = 'agency-2';
insert into messaging_settings (client_id, email_provider) select id, 'gmail' from clients where name in ('A', 'C');

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b, (select id from clients where name = 'C') as c,
       (select id from workflows where name = 'Broken B') as wb;
grant select on fx to authenticated, service_role;

set local role service_role;
select is((select array_agg(workflow_name order by workflow_name) from engine_due_alerts()), array['Broken A', 'Broken B', 'Broken C'],
  'control: every failing workflow is due');
reset role;

-- ---------------------------------------------------------------- a client in Deleted: no alert about its workflows

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select client_delete((select b from fx), 'B')$$, 'the owner moves B to Deleted');
select throws_ok($$select agency_set_alert_client((select b from fx))$$, '42501', null, 'agency_set_alert_client refuses a client in Deleted');
reset role;
select is((select alert_client_id from agencies where name = 'agency-1'), (select a from fx), 'the choice stays A');
set local role service_role;
select is((select array_agg(workflow_name order by workflow_name) from engine_due_alerts()), array['Broken A', 'Broken C'],
  'no alert is due about a workflow of a client in Deleted');
select is(engine_alert_sent((select b from fx), (select wb from fx)), false, 'its alert cannot be claimed either');
select is((select count(*) from engine_owners_and_admins((select b from fx))), 0::bigint, 'nobody is notified for a client in Deleted');
reset role;
select is((select alerted_on from workflows where id = (select wb from fx)), null::date, 'its workflow is not marked');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select client_restore((select b from fx))$$, 'the owner restores B');
reset role;
set local role service_role;
select is((select array_agg(workflow_name order by workflow_name) from engine_due_alerts()), array['Broken A', 'Broken B', 'Broken C'],
  'after the Restore its alert is due again');
reset role;

-- ---------------------------------------------------------------- the alert client in Deleted: its agency's alerts send nothing

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select client_delete((select a from fx), 'A')$$, 'the owner moves the alert client A to Deleted');
reset role;
set local role service_role;
select is((select array_agg(workflow_name order by workflow_name) from engine_due_alerts()), array['Broken C'],
  'agency 1 gets no alert while its alert client is in Deleted (B''s too); agency 2 still does');
select is((select count(*) from engine_owners_and_admins((select a from fx))), 0::bigint, 'the alert client in Deleted has no one to send to');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select throws_ok($$select agency_set_alert_client((select a from fx))$$, '42501', null, 'nor can it be chosen again while in Deleted');
select lives_ok($$select agency_set_alert_client((select b from fx))$$, 'the owner may choose B, a client not in Deleted');
reset role;
-- B has no email sender: nothing due for agency 1 until it has one
insert into messaging_settings (client_id, email_provider) values ((select b from fx), 'gmail');
set local role service_role;
select is((select array_agg(array[workflow_name, alert_client_id::text] order by workflow_name) from engine_due_alerts()),
  array[array['Broken B', (select b from fx)::text], array['Broken C', (select c from fx)::text]],
  'through B, agency 1''s alerts go again, never about A in Deleted');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select client_restore((select a from fx))$$, 'the owner restores A');
select lives_ok($$select agency_set_alert_client((select a from fx))$$, 'and chooses A again');
reset role;
set local role service_role;
select is((select array_agg(workflow_name order by workflow_name) from engine_due_alerts()), array['Broken A', 'Broken B', 'Broken C'],
  'after the Restore every alert is due again');
select is((select array_agg(u::text order by u) from engine_owners_and_admins((select a from fx)) u),
  array['11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555'], 'and the owners and admins are answered again');
reset role;

select * from finish();
rollback;
