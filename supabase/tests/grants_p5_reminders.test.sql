begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(55);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the public records and the queue too (agencies' delete takes only their own), under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
  delete from public.grant_jobs;
end $$;

-- Grant platform Phase 5 Task 5 (spec §6; rulings T1-a, T2-b, T3-b, T5-a, T5-b, PF-4): the daily reminders, every run with a given p_now.
-- T0 is 12:00 UTC (07:00 or 08:00 in New York, the cron's hour) 40 days from today, and every fixture date counts from it (ruling T5-b: the
-- writers check the real clock, so no fixed date can pass). Fixtures (superuser; rolled back): agency 1: O owner, A admin, S1 staff and S3
-- staff, both assigned to client F (funding), both on workspace Wx (Xylo Farms) until S3 is taken off it. Agency 2: O2 owner of client G
-- (Zinnia Foods, workspace Wg), which is Deleted. Every grant's deadline is stated at 17:00 New York time unless it says otherwise.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('88888888-8888-8888-8888-888888888888');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
  (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
          ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '88888888-8888-8888-8888-888888888888', 'staff'),
          ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
  on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('88888888-8888-8888-8888-888888888888')) v (u) where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c join (values ('F', 'Xylo Farms'), ('G', 'Zinnia Foods')) v (c, n) on v.c = c.name;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || left(name, 1) from companies;

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Zinnia Foods') as z,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cZ') as cz;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
-- T0 and its New York date d0; ny(n, time) is that wall time in New York n days after d0; t0(i) is T0 + i; utc(at) is a key's instant
create temp table t as
select (date_trunc('day', now() at time zone 'UTC') + interval '40 days 12 hours') at time zone 'UTC' as t0,
       ((date_trunc('day', now() at time zone 'UTC') + interval '40 days 12 hours') at time zone 'America/New_York')::date as d0;
grant select on t to authenticated, service_role;
create function pg_temp.ny(p_days int, p_time time default '17:00') returns timestamptz language sql stable as $$
  select ((t.d0 + p_days) + p_time) at time zone 'America/New_York' from t $$;
create function pg_temp.d(p_days int) returns date language sql stable as $$ select t.d0 + p_days from t $$;
create function pg_temp.t0(p_after interval default '0') returns timestamptz language sql stable as $$ select t.t0 + p_after from t $$;
create function pg_temp.utc(p_at timestamptz) returns text language sql stable as $$
  select to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') $$;
grant execute on function pg_temp.ny(int, time), pg_temp.d(int), pg_temp.t0(interval), pg_temp.utc(timestamptz) to authenticated, service_role;
-- a record with a stated deadline at p_at in New York
create function pg_temp.rec(p_id text, p_at timestamptz, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_at', to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           'close_date', (p_at at time zone 'America/New_York')::date, 'close_tz', 'America/New_York', 'close_time_basis', 'stated',
           'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.', 'attachments', '[]'::jsonb) || p
$$;
grant execute on function pg_temp.rec(text, timestamptz, jsonb) to service_role;
-- the reminders of this task (other notices, such as a new lead's, are left out)
create function pg_temp.reminders() returns setof notifications language sql stable as $$
  select * from notifications
  where engine_key ~ '^gops:(deadline|dates_check|task_due|task_overdue|checklist|document_expires|version_waiting):' $$;
create function pg_temp.told(p_key_like text) returns text[] language sql stable as $$
  select array_agg(user_id::text order by user_id) from pg_temp.reminders() where engine_key like p_key_like $$;
create function pg_temp.task(p_milestone text) returns bigint language sql stable as $$
  select task_id from grant_milestones where id = pg_temp.id(p_milestone) $$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx,
  array['44444444-4444-4444-4444-444444444444', '88888888-8888-8888-8888-888888888888']::uuid[]) from fx;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into ids select 'Wg', grant_workspace_create(g, z, cz, '{}'::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select 'd14', id from grant_opportunity_upsert(pg_temp.rec('d14', pg_temp.ny(14)));
insert into ids select 'moved', id from grant_opportunity_upsert(pg_temp.rec('moved', pg_temp.ny(28)));
insert into ids select 'sub', id from grant_opportunity_upsert(pg_temp.rec('sub', pg_temp.ny(3)));
insert into ids select 'ms', id from grant_opportunity_upsert(pg_temp.rec('ms', pg_temp.ny(88)));
insert into ids select 'ck', id from grant_opportunity_upsert(pg_temp.rec('ck', pg_temp.ny(10)));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'fx', id from grant_opportunity_upsert(pg_temp.rec('fx', pg_temp.ny(7),
  '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant fx"}'));
select set_config('app.grants_seed', '', true);

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || g, grant_application_start(pg_temp.id('Wx'), pg_temp.id(g))
  from unnest(array['d14', 'moved', 'sub', 'ms', 'ck', 'fx']) g;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into ids select 'app_g', grant_application_start(pg_temp.id('Wg'), pg_temp.id('d14'));
select grant_application_lead_set(pg_temp.id('app_g'), '22222222-2222-2222-2222-222222222222');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id(a), u::uuid)
  from (values ('app_d14', '33333333-3333-3333-3333-333333333333'), ('app_ms', '33333333-3333-3333-3333-333333333333'),
               ('app_moved', '44444444-4444-4444-4444-444444444444'), ('app_sub', '44444444-4444-4444-4444-444444444444'),
               ('app_ck', '44444444-4444-4444-4444-444444444444'), ('app_fx', '44444444-4444-4444-4444-444444444444')) v (a, u);

-- milestones: one due in 2 days, one 4 days overdue (both S1's), one due on T0's day for S3; a plan counted back from the first deadline
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'm_due2', grant_milestone_add(pg_temp.id('app_ms'), 'internal', pg_temp.ny(2), 'America/New_York',
  '44444444-4444-4444-4444-444444444444');
insert into ids select 'm_over', grant_milestone_add(pg_temp.id('app_ms'), 'client_documents', pg_temp.ny(-4), 'America/New_York',
  '44444444-4444-4444-4444-444444444444');
insert into ids select 'm_gone', grant_milestone_add(pg_temp.id('app_ms'), 'submit_by', pg_temp.ny(0), 'America/New_York',
  '88888888-8888-8888-8888-888888888888');
select grant_milestone_plan(pg_temp.id('app_moved'));
-- S3 is taken off the workspace and still reaches the client account (Review Focus 5)
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_workspace_staff_set(pg_temp.id('Wx'), array['44444444-4444-4444-4444-444444444444']::uuid[]);
reset role;
-- the funder moves the deadline a week later after the dates were planned
set local role service_role;
select grant_opportunity_upsert(pg_temp.rec('moved', pg_temp.ny(35)));
reset role;
-- the submission is Task 9's; the stage is set past every trigger, as a fixture
set local session_replication_role = replica;
update grant_applications set stage = 'submitted' where id = pg_temp.id('app_sub');
set local session_replication_role = origin;

-- the checklist of app_ck: a required budget still missing, and an accepted licence valid until d0 + 4, before the deadline
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, x, 'business_document', v.name, 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid()
  from fx, (values ('x-license-1.pdf'), ('x-final-1.pdf')) v (name);
insert into ids select 'd_' || regexp_replace(file_name, '-1.pdf$', ''), id from vault_documents;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, valid_until)
  select f, x, pg_temp.id('Wx'), d.id, 'other', case when d.file_name = 'x-license-1.pdf' then pg_temp.d(4) end
  from fx, vault_documents d;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'i_budget', grant_package_item_add(pg_temp.id('app_ck'), 'Project budget', 'budget', true);
insert into ids select 'i_license', grant_package_item_add(pg_temp.id('app_ck'), 'Business license', 'registration', false);
select grant_package_item_set(pg_temp.id('i_license'), pg_temp.id('d_x-license'));
select grant_package_item_accept(pg_temp.id('i_license'));
-- a version of app_ck registered 3 days before T0
insert into ids select 'v_ck', grant_version_begin(pg_temp.id('app_ck'), pg_temp.id('d_x-final'), 'outside_upload', null);
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v_ck'), repeat('a', 64), 100);
reset role;
update grant_application_versions set created_at = pg_temp.t0('-3 days') where id = pg_temp.id('v_ck');
-- client G is Deleted
update clients set deleted_at = now() where id = (select g from fx);

-- ---------------------------------------------------------------- who may run it

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_ops_daily(now())$$, '42501', null, 'a member cannot run the daily reminders, not even an owner');
reset role;
select is(array[has_function_privilege('anon', 'public.grant_ops_daily(timestamptz)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_ops_daily(timestamptz)', 'execute'),
                has_function_privilege('service_role', 'public.grant_ops_daily(timestamptz)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_ops_remind(bigint, uuid[], text, text, text)', 'execute'),
                has_function_privilege('service_role', 'private.grant_ops_remind(bigint, uuid[], text, text, text)', 'execute')],
  array[false, false, true, false, false], 'only the service role runs it; its helper is SQL''s only');
select is((select schedule || ' ' || command from cron.job where jobname = 'grants-ops-daily'), '0 12 * * * select public.grant_ops_daily(now())',
  'grants-ops-daily runs it at 12:00 UTC, once a day');

-- ---------------------------------------------------------------- T0

select set_config('request.jwt.claims', '', true); -- the runs below carry no JWT, as cron's do
set local role service_role;
select is(grant_ops_daily(pg_temp.t0()),
  '{"deadline": 4, "deadline_changed": 1, "milestone_due": 1, "milestone_overdue": 2, "checklist_missing": 1, "document_expires": 1, "version_waiting": 2, "package_waiting": 0, "client_approval_waiting": 0}'::jsonb,
  'T0: the counts per notice kind');
reset role;

-- the funder's deadline 14 days out: the lead and the workspace's assigned staff, once each
select is(pg_temp.told('gops:deadline:' || pg_temp.id('app_d14') || ':' || pg_temp.utc(pg_temp.ny(14)) || ':14:%'),
  array['33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444'],
  '14 days before the deadline: one notice each to the lead (an admin) and the assigned staff, keyed by the deadline and the threshold');
select is((select row(text, link)::text from pg_temp.reminders()
           where engine_key like 'gops:deadline:' || pg_temp.id('app_d14') || ':%:44444444-4444-4444-4444-444444444444'),
  (select row('The funder''s deadline for the Xylo Farms application for Rural business grant d14 is in 14 days.',
              '/clients/' || f || '/grants/applications/' || pg_temp.id('app_d14'))::text from fx),
  'naming the customer and the grant, with the application''s link');
select is(pg_temp.told('gops:deadline:' || pg_temp.id('app_sub') || ':%'), null, 'a submitted application gets no deadline notice');
select is(pg_temp.told('gops:deadline:' || pg_temp.id('app_moved') || ':%'), null, 'nor one whose deadline is 35 days away');

-- the deadline moved after the dates were planned
select is(pg_temp.told('gops:dates_check:' || pg_temp.id('app_moved') || ':' || pg_temp.utc(pg_temp.ny(35)) || ':%'), array['44444444-4444-4444-4444-444444444444'],
  'a deadline moved after the dates were planned: one notice to the lead, keyed by the new deadline');
select is((select text from pg_temp.reminders() where engine_key like 'gops:dates_check:%'),
  'The funder''s deadline for the Xylo Farms application for Rural business grant moved changed after its dates were planned. Check your dates.',
  'telling them to check the dates');
select is(pg_temp.told('gops:dates_check:' || pg_temp.id('app_ms') || ':%'), null, 'milestones added by hand were not planned from a deadline');

-- milestones
select is(pg_temp.told('gops:task_due:' || pg_temp.task('m_due2') || ':%'), array['44444444-4444-4444-4444-444444444444'],
  'a milestone task due in 2 days: its assignee');
select is((select text from pg_temp.reminders() where engine_key like 'gops:task_due:' || pg_temp.task('m_due2') || ':%'),
  'Milestone due in 2 days: internal review done for the Xylo Farms application for Rural business grant ms.', 'in plain words');
select is(pg_temp.told('gops:task_overdue:' || pg_temp.task('m_over') || ':%:0:%'),
  array['33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444'],
  'a task 4 days overdue: its assignee and, past 3 days, the lead');
select is((select text from pg_temp.reminders() where engine_key like 'gops:task_overdue:' || pg_temp.task('m_over') || ':%:44444444-4444-4444-4444-444444444444'),
  'Milestone overdue by 4 days: client documents due for the Xylo Farms application for Rural business grant ms.', 'saying by how much');
select is(pg_temp.told('gops:task_due:' || pg_temp.task('m_gone') || ':%'), null,
  'an assignee taken off the workspace is not told of a task due today (Review Focus 5)');

-- the checklist, the expiring document and the version waiting for approval
select is(pg_temp.told('gops:checklist:' || pg_temp.id('app_ck') || ':%'), array['44444444-4444-4444-4444-444444444444'],
  'a required item missing 10 days before the deadline: one weekly notice to the lead');
select is((select text from pg_temp.reminders() where engine_key like 'gops:checklist:%'),
  '1 required document is still missing for the Xylo Farms application for Rural business grant ck with the funder''s deadline in 10 days.',
  'saying how many and when the deadline is');
select is(pg_temp.told('gops:document_expires:' || pg_temp.id('i_license') || ':' || pg_temp.id('d_x-license') || ':%'),
  array['44444444-4444-4444-4444-444444444444'], 'an accepted document valid until before the deadline: one notice to the lead');
select is((select text from pg_temp.reminders() where engine_key like 'gops:document_expires:%'),
  'The document for "Business license" on the Xylo Farms application for Rural business grant ck expires before the funder''s deadline.',
  'naming the item');
select is(pg_temp.told('gops:version_waiting:' || pg_temp.id('v_ck') || ':%'),
  array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333'],
  'a version registered 3 days ago: one notice to the owners and admins');
select is((select text from pg_temp.reminders() where engine_key like 'gops:version_waiting:%:11111111-1111-1111-1111-111111111111'),
  'Version 1 of the Xylo Farms application for Rural business grant ck has waited more than 2 days for your approval.', 'in plain words');

-- test data, the Deleted client and the person who lost access
select is(pg_temp.told('gops:deadline:' || pg_temp.id('app_fx') || ':%:7:%'), array['44444444-4444-4444-4444-444444444444'],
  'a test-data application gets its notices too (staff test the flow)');
select is((select text from pg_temp.reminders() where engine_key like 'gops:deadline:' || pg_temp.id('app_fx') || ':%'),
  'Test data: The funder''s deadline for the Xylo Farms application for TEST DATA: Rural business grant fx is in 7 days.',
  'starting with "Test data: "');
select is((select count(*) from pg_temp.reminders() n where n.client_id = (select g from fx)), 0::bigint,
  'a Deleted client gets nothing (its application is 14 days from the same deadline)');
select is((select count(*) from pg_temp.reminders() n where n.user_id = '88888888-8888-8888-8888-888888888888'), 0::bigint,
  'the person taken off the workspace gets no notice naming the customer');

-- ---------------------------------------------------------------- the same day again, and the next day

insert into ids select 'n_t0', count(*) from pg_temp.reminders();
insert into ids select 'r_t0', sum(repeats) from pg_temp.reminders();
set local role service_role;
select is(grant_ops_daily(pg_temp.t0('1 hour')),
  '{"deadline": 0, "deadline_changed": 0, "milestone_due": 0, "milestone_overdue": 0, "checklist_missing": 0, "document_expires": 0, "version_waiting": 0, "package_waiting": 0, "client_approval_waiting": 0}'::jsonb,
  'a second run the same day sends nothing');
reset role;
select is(array[(select count(*) from pg_temp.reminders()), (select sum(repeats) from pg_temp.reminders())],
  array[pg_temp.id('n_t0'), pg_temp.id('r_t0')], 'no new row and no repeat counted: a notice already sent is left as it is');
set local role service_role;
select is(grant_ops_daily(pg_temp.t0('1 day')),
  '{"deadline": 0, "deadline_changed": 0, "milestone_due": 0, "milestone_overdue": 0, "checklist_missing": 0, "document_expires": 0, "version_waiting": 0, "package_waiting": 0, "client_approval_waiting": 0}'::jsonb,
  'the next day adds nothing: 13 days out is still the 14-day notice, the overdue task''s week is the same, the checklist''s week too, and '
  || 'the expiring document and the waiting version are told once');
reset role;
select is((select array[count(*), sum(repeats)] from pg_temp.reminders()), array[pg_temp.id('n_t0'), pg_temp.id('r_t0')],
  'still no new row and no repeat');

-- ---------------------------------------------------------------- seven days later

-- a lead who no longer works on this customer's grants (still in the client account) counts as no lead (ruling T1-a)
update grant_applications set lead_user_id = '88888888-8888-8888-8888-888888888888' where id = pg_temp.id('app_fx');
set local role service_role;
select is(grant_ops_daily(pg_temp.t0('7 days')),
  '{"deadline": 4, "deadline_changed": 0, "milestone_due": 0, "milestone_overdue": 5, "checklist_missing": 1, "document_expires": 0, "version_waiting": 0, "package_waiting": 0, "client_approval_waiting": 0}'::jsonb,
  'T0 + 7 days: the counts per notice kind');
reset role;
select is(pg_temp.told('gops:task_overdue:' || pg_temp.task('m_over') || ':%:1:%'),
  array['33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444'],
  '7 days later the overdue task adds one more notice each (its second week)');
select is(pg_temp.told('gops:task_overdue:' || pg_temp.task('m_gone') || ':%'), array['33333333-3333-3333-3333-333333333333'],
  'the task of the person taken off the workspace, 7 days overdue, reaches only the lead');
select is(pg_temp.told('gops:deadline:' || pg_temp.id('app_d14') || ':%:7:%'),
  array['33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444'], 'the 7-day deadline notice is a new one');
select is(pg_temp.told('gops:deadline:' || pg_temp.id('app_fx') || ':%:0:%'), array['44444444-4444-4444-4444-444444444444'],
  'on the deadline day the assigned staff are told, never a lead who lost access');
select is((select text from pg_temp.reminders() where engine_key like 'gops:deadline:' || pg_temp.id('app_fx') || ':%:0:%'),
  'Test data: The funder''s deadline for the Xylo Farms application for TEST DATA: Rural business grant fx is today.', 'saying it is today');
select is(pg_temp.told('gops:checklist:' || pg_temp.id('app_ck') || ':%'),
  array['44444444-4444-4444-4444-444444444444', '44444444-4444-4444-4444-444444444444'], 'the missing budget''s second weekly notice');
select is((select count(*) from pg_temp.reminders() where engine_key like 'gops:document_expires:%'), 1::bigint,
  'the expiring document was told once and never again');
select ok((select bool_and(text like 'Test data: %') from pg_temp.reminders()
           where link = (select '/clients/' || f || '/grants/applications/' || pg_temp.id('app_fx') from fx)),
  'every notice of the test-data application starts with "Test data: "');
select ok((select bool_and(text not like 'Test data:%') and count(*) > 0 from pg_temp.reminders()
           where link <> (select '/clients/' || f || '/grants/applications/' || pg_temp.id('app_fx') from fx)), 'and no notice of live data does');
select is((select count(*) from pg_temp.reminders() n where n.user_id = '88888888-8888-8888-8888-888888888888' or n.client_id = (select g from fx)),
  0::bigint, 'still nothing for the person who lost access, nor for the Deleted client');

-- ---------------------------------------------------------------- a deadline with no stated time, and one late in the evening (T0 + 8 days)

-- made now, so the counts above stay as they were: nt closes on d0 + 11 with no time (planned, then left alone); ntm on d0 + 30 with no time
-- (planned, then moved a week by date); late at 23:59 New York on d0 + 8, which is already the next day in UTC (ruling T5-a)
set local role service_role;
insert into ids select v.g, u.id from (values ('nt', 11), ('ntm', 30)) v (g, n),
  lateral grant_opportunity_upsert(pg_temp.rec(v.g, pg_temp.ny(v.n), '{"close_at": null, "close_tz": null, "close_time_basis": "unknown"}')) u;
insert into ids select 'late', id from grant_opportunity_upsert(pg_temp.rec('late', pg_temp.ny(8, '23:59')));
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || g, grant_application_start(pg_temp.id('Wx'), pg_temp.id(g)) from unnest(array['nt', 'ntm', 'late']) g;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id('app_' || g), '44444444-4444-4444-4444-444444444444') from unnest(array['nt', 'ntm', 'late']) g;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_milestone_plan(pg_temp.id('app_nt')), grant_milestone_plan(pg_temp.id('app_ntm'));
reset role;
set local role service_role;
select grant_opportunity_upsert(pg_temp.rec('ntm', pg_temp.ny(37), '{"close_at": null, "close_tz": null, "close_time_basis": "unknown"}'));
reset role;
select set_config('request.jwt.claims', '', true);
set local role service_role;
select grant_ops_daily(pg_temp.t0('8 days'));
reset role;
select is(pg_temp.told('gops:deadline:' || pg_temp.id('app_nt') || ':' || pg_temp.d(11) || ':3:%'), array['44444444-4444-4444-4444-444444444444'],
  'a deadline with no stated time counts from its close date: 3 days out, keyed by that date');
select is((select text from pg_temp.reminders() where engine_key like 'gops:deadline:' || pg_temp.id('app_nt') || ':%'),
  'The funder''s deadline for the Xylo Farms application for Rural business grant nt is in 3 days.', 'in plain words');
select is(pg_temp.told('gops:dates_check:' || pg_temp.id('app_nt') || ':%'), null,
  'dates planned from a close date with no time, and that date unchanged: no "check your dates"');
select is(pg_temp.told('gops:dates_check:' || pg_temp.id('app_ntm') || ':' || pg_temp.d(37) || ':%'), array['44444444-4444-4444-4444-444444444444'],
  'the same close date moved a week: one "check your dates" to the lead, keyed by the new date');
select is(pg_temp.told('gops:deadline:' || pg_temp.id('app_late') || ':%'), array['44444444-4444-4444-4444-444444444444'],
  'a deadline at 23:59 New York gets one notice the morning of its day');
select is((select substr(engine_key, 1, length(engine_key) - 37) || ' ' || text from pg_temp.reminders()
           where engine_key like 'gops:deadline:' || pg_temp.id('app_late') || ':%'),
  'gops:deadline:' || pg_temp.id('app_late') || ':' || pg_temp.utc(pg_temp.ny(8, '23:59')) || ':0 '
    || 'The funder''s deadline for the Xylo Farms application for Rural business grant late is today.',
  'the day notice, saying it is today: days count in the deadline''s zone, not in UTC (ruling T5-a)');

-- ---------------------------------------------------------------- after submission (ruling T11-a, T0 + 8 days)

-- planned pre-submission milestones stop reminding once the application is submitted, awarded, declined or withdrawn; follow_up and report_due go on
set local role service_role;
insert into ids select 'o_' || g, id from unnest(array['zs', 'za', 'zo']) g, lateral grant_opportunity_upsert(pg_temp.rec(g, pg_temp.ny(60)));
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || g, grant_application_start(pg_temp.id('Wx'), pg_temp.id('o_' || g)) from unnest(array['zs', 'za', 'zo']) g;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id('app_' || g), '44444444-4444-4444-4444-444444444444') from unnest(array['zs', 'za', 'zo']) g;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'm_zs_int', grant_milestone_add(pg_temp.id('app_zs'), 'internal', pg_temp.ny(4), 'America/New_York', '44444444-4444-4444-4444-444444444444');
insert into ids select 'm_zs_fu', grant_milestone_add(pg_temp.id('app_zs'), 'follow_up', pg_temp.ny(9), 'America/New_York', '44444444-4444-4444-4444-444444444444');
insert into ids select 'm_za_rep', grant_milestone_add(pg_temp.id('app_za'), 'report_due', pg_temp.ny(4), 'America/New_York', '44444444-4444-4444-4444-444444444444');
insert into ids select 'm_zo_int', grant_milestone_add(pg_temp.id('app_zo'), 'internal', pg_temp.ny(4), 'America/New_York', '44444444-4444-4444-4444-444444444444');
reset role;
set local session_replication_role = replica;
update grant_applications set stage = 'submitted' where id = pg_temp.id('app_zs');
update grant_applications set stage = 'awarded' where id = pg_temp.id('app_za');
set local session_replication_role = origin;
select set_config('request.jwt.claims', '', true);
set local role service_role;
select grant_ops_daily(pg_temp.t0('8 days'));
reset role;
select is(pg_temp.told('gops:task_overdue:' || pg_temp.task('m_zs_int') || ':%'), null, 'a submitted application''s overdue internal milestone sends no reminder');
select is(pg_temp.told('gops:task_due:' || pg_temp.task('m_zs_fu') || ':%'), array['44444444-4444-4444-4444-444444444444'],
  'the same application''s due follow-up milestone still reminds');
select is(pg_temp.told('gops:task_overdue:' || pg_temp.task('m_za_rep') || ':%'), array['44444444-4444-4444-4444-444444444444'],
  'an awarded application''s overdue report milestone still reminds');
select is(pg_temp.told('gops:task_overdue:' || pg_temp.task('m_zo_int') || ':%'), array['44444444-4444-4444-4444-444444444444'],
  'an open application''s overdue internal milestone still reminds');

-- ---------------------------------------------------------------- stage 2 (T5 M4, M5; T0 + 9 days)

-- rm: planned from a stated deadline, then the funder removes the deadline; app_moved: back from d0 + 35 to d0 + 28, the deadline its
-- dates were planned from; cx: a required document attached and accepted that expired on d0 + 5, the deadline on d0 + 20
set local role service_role;
insert into ids select 'rm', id from grant_opportunity_upsert(pg_temp.rec('rm', pg_temp.ny(50)));
insert into ids select 'cx', id from grant_opportunity_upsert(pg_temp.rec('cx', pg_temp.ny(20)));
reset role;
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, x, 'business_document', 'x-old-1.pdf', 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid() from fx;
insert into ids select 'd_x-old', id from vault_documents where file_name = 'x-old-1.pdf';
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, valid_until)
  select f, x, pg_temp.id('Wx'), pg_temp.id('d_x-old'), 'other', pg_temp.d(5) from fx;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || g, grant_application_start(pg_temp.id('Wx'), pg_temp.id(g)) from unnest(array['rm', 'cx']) g;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id('app_' || g), '44444444-4444-4444-4444-444444444444') from unnest(array['rm', 'cx']) g;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_milestone_plan(pg_temp.id('app_rm'));
insert into ids select 'i_old', grant_package_item_add(pg_temp.id('app_cx'), 'Insurance certificate', 'other', true);
select grant_package_item_set(pg_temp.id('i_old'), pg_temp.id('d_x-old'));
select grant_package_item_accept(pg_temp.id('i_old'));
reset role;
set local role service_role;
select grant_opportunity_upsert(pg_temp.rec('rm', pg_temp.ny(50), '{"close_at": null, "close_date": null, "close_tz": null, "close_time_basis": "unknown"}'));
select grant_opportunity_upsert(pg_temp.rec('moved', pg_temp.ny(28)));
reset role;
select set_config('request.jwt.claims', '', true);
set local role service_role;
select grant_ops_daily(pg_temp.t0('9 days'));
reset role;
select is(pg_temp.told('gops:dates_check:' || pg_temp.id('app_rm') || ':none:%'), array['44444444-4444-4444-4444-444444444444'],
  'a deadline removed after the dates were planned: one "check your dates" to the lead');
select is((select text from pg_temp.reminders() where engine_key like 'gops:dates_check:' || pg_temp.id('app_rm') || ':%'),
  'The funder''s deadline for the Xylo Farms application for Rural business grant rm was removed after its dates were planned. Check your dates.',
  'saying it was removed');
select is(pg_temp.told('gops:dates_check:' || pg_temp.id('app_moved') || ':' || pg_temp.utc(pg_temp.ny(28)) || ':%'),
  array['44444444-4444-4444-4444-444444444444'],
  'a deadline moved back to the one the dates were planned from, after a "check your dates": told again, keyed by that deadline');
select is((select text from pg_temp.reminders() where engine_key like 'gops:checklist:' || pg_temp.id('app_cx') || ':%'),
  '1 required document is still missing for the Xylo Farms application for Rural business grant cx with the funder''s deadline in 11 days.',
  'an attached document that has expired counts as missing, as the checklist shows it');

select * from finish();
rollback;
