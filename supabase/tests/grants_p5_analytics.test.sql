begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(23);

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

-- Grant platform Phase 5 Task 13 (spec §7, §8; rulings T11-a, T12-a, T1-a, C-8; Review Focus 4): the analytics equal hand counts of a fixed
-- set, built through the writers, with test data left out. Every date counts from now() (ruling T5-b); client F keeps the zone UTC.
-- Fixtures (superuser; rolled back): agency 1: O owner, A admin, S1 staff on workspace Wx (Xylo Farms), assigned to client F (funding).
-- Agency 2: O2 owner of client G. Six live applications in Wx: a1 awarded (100,000.00, corrected to 150,000.00; a resubmission corrected its
-- submission), a2 awarded 40,000.00, a3 declined, a4 withdrawn after submission (late), a5 submitted and waiting (no amount, deadline time
-- unknown), a6 drafting. Two test-data applications: t1 submitted and awarded, t2 drafting with an overdue milestone. Leads: S1 leads a1, a2,
-- a5, t1 and t2; A leads a3 and a6; a4 has none.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
  (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
          ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
  on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'F';
insert into companies (client_id, name) select c.id, 'Xylo Farms' from clients c where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, v.n from companies, (values ('cX'), ('Dana')) v (n);

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from companies where name = 'Xylo Farms') as x,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'Dana') as dana;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
-- ny(n) is 17:00 in New York n days after today there
create function pg_temp.ny(p_days int) returns timestamptz language sql stable as $$
  select ((now() at time zone 'America/New_York')::date + p_days + time '17:00') at time zone 'America/New_York' $$;
create function pg_temp.rec(p_id text, p jsonb) returns jsonb language sql stable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.',
           'attachments', '[]'::jsonb) || p
$$;
create function pg_temp.stated(p_at timestamptz, p_funder text) returns jsonb language sql stable as $$
  select jsonb_build_object('close_at', to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'close_date', (p_at at time zone 'America/New_York')::date,
           'close_tz', 'America/New_York', 'close_time_basis', 'stated', 'funder_name', p_funder) $$;
grant execute on function pg_temp.rec(text, jsonb), pg_temp.stated(timestamptz, text), pg_temp.ny(int) to service_role;
-- the analytics as the given user, all time unless a period is given
create function pg_temp.an(p_user text, p_from date default null, p_to date default null, p_lead uuid default null) returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.grant_ops_analytics((select f from fx), p_from, p_to, p_lead);
end $$;
grant execute on function pg_temp.an(text, date, date, uuid) to authenticated;
-- an application's entry into a stage, moved to a hand time
create function pg_temp.entered(p_app text, p_stage text, p_days_ago int) returns void language sql as $$
  update grant_application_events set at = now() - p_days_ago * interval '1 day' where application_id = pg_temp.id(p_app) and to_stage = p_stage $$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select v.g, id from (values ('ga', 30, 'Rural Development Agency'), ('gb', 30, 'Rural Development Agency'),
                                            ('gc', 30, 'Small Business Office'), ('gd', 30, 'Small Business Office'),
                                            ('gf', 10, 'Rural Development Agency')) v (g, days, funder),
  lateral grant_opportunity_upsert(pg_temp.rec(v.g, pg_temp.stated(pg_temp.ny(v.days), v.funder)));
insert into ids select 'ge', id from grant_opportunity_upsert(pg_temp.rec('ge', jsonb_build_object('close_date', current_date + 60,
  'close_time_basis', 'unknown', 'funder_name', 'Small Business Office')));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select g, id from unnest(array['gt1', 'gt2']) g,
  lateral grant_opportunity_upsert(pg_temp.rec(g, pg_temp.stated(pg_temp.ny(5), 'Rural Development Agency')
    || '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'));
select set_config('app.grants_seed', '', true);

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || a, grant_application_start(pg_temp.id('Wx'), pg_temp.id(g))
  from (values ('a1', 'ga'), ('a2', 'gb'), ('a3', 'gc'), ('a4', 'gd'), ('a5', 'ge'), ('a6', 'gf'), ('t1', 'gt1'), ('t2', 'gt2')) v (a, g);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id('app_' || v.a), v.lead::uuid)
  from (values ('a1', '44444444-4444-4444-4444-444444444444'), ('a2', '44444444-4444-4444-4444-444444444444'),
               ('a5', '44444444-4444-4444-4444-444444444444'), ('t1', '44444444-4444-4444-4444-444444444444'),
               ('t2', '44444444-4444-4444-4444-444444444444'), ('a3', '33333333-3333-3333-3333-333333333333'),
               ('a6', '33333333-3333-3333-3333-333333333333')) v (a, lead);
reset role;
-- every application on the outside track, at drafting
update grant_applications set prep_track = 'outside', stage = 'drafting' where id in (select id from ids where name like 'app\_%');

-- milestones, while every application is still being written: on a6 one open (due in 5 days), one done on time, one done late and one
-- overdue; on a5 two planned ones never ticked before the submission, one past due and one due in 3 days (the submission closes them:
-- ruling F-1, closed without being ticked) and a funder follow-up due in 2 days; on test-data t2 an overdue one
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'm_' || v.n, grant_milestone_add(pg_temp.id(v.app), v.kind, now() + v.due * interval '1 day', 'America/New_York', v.who::uuid)
  from (values ('open', 'app_a6', 'internal', 5, '33333333-3333-3333-3333-333333333333'),
               ('ontime', 'app_a6', 'client_documents', -3, '33333333-3333-3333-3333-333333333333'),
               ('late', 'app_a6', 'internal', -6, '33333333-3333-3333-3333-333333333333'),
               ('over', 'app_a6', 'client_approval', -2, '33333333-3333-3333-3333-333333333333'),
               ('unticked', 'app_a5', 'client_approval', -10, '44444444-4444-4444-4444-444444444444'),
               ('unticked2', 'app_a5', 'client_documents', 3, '44444444-4444-4444-4444-444444444444'),
               ('follow', 'app_a5', 'follow_up', 2, '44444444-4444-4444-4444-444444444444'),
               ('t2', 'app_t2', 'internal', -1, '44444444-4444-4444-4444-444444444444')) v (n, app, kind, due, who);
reset role;
update tasks t set done_at = now() - v.ago * interval '1 day' from (values ('m_ontime', 4), ('m_late', 2)) v (m, ago), grant_milestones g
  where g.id = pg_temp.id(v.m) and t.client_id = g.client_id and t.id = g.task_id;

-- the customer's files: each final file, each signed approval form, the award and decline letters
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, x, 'business_document', v.n || '-1.pdf', 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid()
  from fx, unnest(array['version-a', 'version-b', 'version-c', 'version-d', 'version-e', 'version-t', 'form-a', 'form-b', 'form-c', 'form-d',
                        'form-e', 'form-t', 'award', 'decline']) v (n);
-- d_version-a is a1's final file, d_form-a its signed form, and so on (a vault file name is letters and a number)
insert into ids select 'd_' || regexp_replace(file_name, '-1\.pdf$', ''), id from vault_documents;
create function pg_temp.letter(p_app text) returns text language sql immutable as $$ select case p_app when 't1' then 't' else chr(96 + right(p_app, 1)::int) end $$;
grant execute on function pg_temp.letter(text) to authenticated;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select f, x, pg_temp.id('Wx'), d.id, 'other' from fx, vault_documents d;

-- a1 to a5 and t1: a version, approved inside the agency, the client's signed form 50 days ago, then the submission
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v_' || a, grant_version_begin(pg_temp.id('app_' || a), pg_temp.id('d_version-' || pg_temp.letter(a)), 'outside_upload', null)
  from unnest(array['a1', 'a2', 'a3', 'a4', 'a5', 't1']) a;
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v_' || a), repeat('a', 64), 100) from unnest(array['a1', 'a2', 'a3', 'a4', 'a5', 't1']) a;
reset role;
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select grant_version_internal_approve(pg_temp.id('v_' || a), null) from unnest(array['a1', 'a2', 'a3', 'a4', 'a5', 't1']) a;
reset role;
update grant_application_versions set created_at = now() - interval '60 days' where id in (select id from ids where name like 'v\_%');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_client_approval_record(jsonb_build_object('version_id', pg_temp.id('v_' || a), 'decision', 'approved',
    'approver_contact_id', fx.dana, 'approver_name', 'Dana Xylo', 'approver_title', 'Owner', 'authority_confirmed', true,
    'method', 'signed_document', 'evidence_document_id', pg_temp.id('d_form-' || pg_temp.letter(a)), 'client_decided_at', now() - interval '50 days',
    'client_decided_tz', 'America/Chicago'))
  from fx, unnest(array['a1', 'a2', 'a3', 'a4', 'a5', 't1']) a;
-- asked for: a1 120,000.00 then, corrected, 150,000.00; a2 50,000.00; a3 80,000.00; a4 20,000.00; a5 not stated; t1 999,999.00
insert into ids select 's_' || v.a, grant_submission_record(jsonb_build_object('version_id', pg_temp.id('v_' || v.a),
    'submitted_at', now() - v.ago * interval '1 day', 'submitted_tz', 'America/New_York', 'submitted_by_name', 'Dana Xylo', 'channel', 'grants_gov',
    'confirmation_number', 'GRANT-' || v.a, 'requested_cents', v.cents))
  from (values ('a1', 40, 12000000), ('a2', 20, 5000000), ('a3', 15, 8000000), ('a4', 14, 2000000), ('a5', 5, null), ('t1', 6, 99999900)) v (a, ago, cents);
insert into ids select 's_a1b', grant_submission_record(jsonb_build_object('version_id', pg_temp.id('v_a1'), 'supersedes_id', pg_temp.id('s_a1'),
    'submitted_at', now() - interval '39 days', 'submitted_tz', 'America/New_York', 'submitted_by_name', 'Dana Xylo', 'channel', 'grants_gov',
    'confirmation_number', 'GRANT-a1b', 'requested_cents', 15000000));
-- the decisions, from the funder's notices: a1's award corrected from 100,000.00 to 150,000.00 by an admin
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
insert into ids select 'o_' || v.a, grant_outcome_record(jsonb_build_object('submission_id', pg_temp.id(v.s), 'decision', v.decision,
    'decided_on', current_date - v.ago, 'notice_document_id', pg_temp.id(v.notice), 'amount_awarded_cents', v.cents))
  from (values ('a1', 's_a1b', 'awarded', 10, 'd_award', 10000000), ('a2', 's_a2', 'awarded', 8, 'd_award', 4000000),
               ('a3', 's_a3', 'declined', 3, 'd_decline', null), ('a4', 's_a4', 'withdrawn', 2, null, null),
               ('t1', 's_t1', 'awarded', 1, 'd_award', 50000000)) v (a, s, decision, ago, notice, cents);
insert into ids select 'o_a1b', grant_outcome_record(jsonb_build_object('submission_id', pg_temp.id('s_a1b'), 'decision', 'awarded',
    'decided_on', current_date - 10, 'notice_document_id', pg_temp.id('d_award'), 'amount_awarded_cents', 15000000,
    'supersedes_id', pg_temp.id('o_a1'), 'correction_note', 'The letter states 150,000.00; 100,000.00 was a typing slip.'));
reset role;

-- as a fixture: a4's deadline passed before its submission (late); the stage entries at hand times
update grant_submissions set deadline_at = submitted_at - interval '1 hour' where id = pg_temp.id('s_a4');
select pg_temp.entered(v.a, v.s, v.ago)
  from (values ('app_a1', 'submitted', 40), ('app_a1', 'awarded', 10), ('app_a2', 'submitted', 20), ('app_a2', 'awarded', 8),
               ('app_a3', 'submitted', 15), ('app_a3', 'declined', 3), ('app_a4', 'submitted', 14), ('app_a4', 'withdrawn', 2),
               ('app_a5', 'submitted', 5), ('app_t1', 'submitted', 6), ('app_t1', 'awarded', 1)) v (a, s, ago);
-- after a5's submission, a planned step added by hand and never ticked: no submission closed it, but T11-a still counts it closed unticked
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'm_after', grant_milestone_add(pg_temp.id('app_a5'), 'client_approval', now() - interval '1 day', 'America/New_York',
  '44444444-4444-4444-4444-444444444444');
reset role;

-- ---------------------------------------------------------------- the set as built

select is((select array_agg(a.stage || ':' || (o.data_origin <> 'live') order by ids.name) from grant_applications a
           join ids on ids.id = a.id and ids.name like 'app\_%' join grant_opportunities o on o.id = a.opportunity_id),
  array['awarded:false', 'awarded:false', 'declined:false', 'withdrawn:false', 'submitted:false', 'drafting:false', 'awarded:true', 'drafting:true'],
  'six live applications (2 awarded, 1 declined, 1 withdrawn after submission, 1 waiting, 1 drafting) and two of test data');
select is((select array[count(*) filter (where s.test_data), count(*) filter (where not s.test_data)] from grant_submissions s)
          || (select array[count(*) filter (where o.test_data), count(*) filter (where not o.test_data)] from grant_outcomes o)
          || (select array[count(*) filter (where m.test_data), count(*) filter (where not m.test_data)] from grant_milestones m),
  array[1, 6, 1, 5, 1, 8]::bigint[], 'live and test-data submissions, outcomes and milestones all exist');
select is((select array_agg(row(ids.name, t.done_at is not null, m.closed_by_submission_id = pg_temp.id('s_a5'))::text order by ids.name)
           from ids join grant_milestones m on m.id = ids.id join tasks t on t.client_id = m.client_id and t.id = m.task_id
           where ids.name in ('m_unticked', 'm_unticked2', 'm_after')),
  array[row('m_after', false, null::boolean)::text, row('m_unticked', true, true)::text, row('m_unticked2', true, true)::text],
  'a5''s submission closed its two open planned steps and says so (ruling F-1); the one added after it is still open');

-- ---------------------------------------------------------------- who may call it

select is(array[has_function_privilege('anon', 'public.grant_ops_analytics(bigint, date, date, uuid)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_ops_analytics(bigint, date, date, uuid)', 'execute'),
                (select p.prosecdef from pg_proc p where p.oid = 'public.grant_ops_analytics(bigint, date, date, uuid)'::regprocedure)],
  array[false, true, true], 'members (not anon) call it: a definer that answers owners and admins only (below)');
set local role authenticated;
select throws_ok($$select pg_temp.an('44444444-4444-4444-4444-444444444444')$$, 'GR004', 'Only owners and admins can do this for grants.',
  'staff of the workspace: GR004 (spec §8: staff see their own numbers on My grant work)');
select throws_ok($$select pg_temp.an('22222222-2222-2222-2222-222222222222')$$, '42501', null, 'the owner of another agency does not reach the client');
select is(pg_temp.an('33333333-3333-3333-3333-333333333333'), pg_temp.an('11111111-1111-1111-1111-111111111111'),
  'the admin sees what the owner sees');

-- ---------------------------------------------------------------- all time, by hand

reset role;
create temp table r as select pg_temp.an('11111111-1111-1111-1111-111111111111') as j;
grant select on r to authenticated;
set local role authenticated;
select is((select j -> 'excluded_test_rows' from r), '2'::jsonb, 'the two test-data applications are left out, and counted');
select is((select j -> 'workload' from r),
  jsonb_build_array(
    jsonb_build_object('lead', '33333333-3333-3333-3333-333333333333', 'open_applications', 1, 'open_tasks', 2, 'overdue_tasks', 1, 'deadlines_14_days', 1),
    jsonb_build_object('lead', '44444444-4444-4444-4444-444444444444', 'open_applications', 1, 'open_tasks', 1, 'overdue_tasks', 0, 'deadlines_14_days', 0)),
  'workload per lead: A leads a6 (2 open tasks, 1 overdue, the funder''s deadline in 10 days); S1 leads a5 (its follow-up; the unticked planned one is closed); t2 is not counted');
select is((select (j -> 'submitted') - 'by_month' - 'by_funder' from r), '{"cents": 30000000, "submissions": 5, "no_amount": 1}'::jsonb,
  'submitted funding: the newest submission of each application only (a1 counts 150,000.00 once), and a5 with no amount');
select is((select j -> 'submitted' -> 'by_funder' from r),
  '[{"funder": "Rural Development Agency", "cents": 20000000, "submissions": 2}, {"funder": "Small Business Office", "cents": 10000000, "submissions": 3}]'::jsonb,
  'by funder');
select is((select j -> 'submitted' -> 'by_month' from r),
  (select jsonb_agg(jsonb_build_object('month', m, 'cents', c, 'submissions', n) order by m)
   from (select to_char((now() - v.ago * interval '1 day') at time zone 'UTC', 'YYYY-MM') as m, sum(v.cents) as c, count(*) as n
         from (values (39, 15000000), (20, 5000000), (15, 8000000), (14, 2000000), (5, 0)) v (ago, cents) group by 1) x),
  'by month, in the client''s zone');
select is((select j -> 'awards' from r), '{"awarded": 2, "declined": 1, "withdrawn": 1, "cents": 19000000}'::jsonb,
  'awards: 2 awarded (a1 at its corrected 150,000.00, once, and 40,000.00), 1 declined, 1 withdrawn; t1''s award is test data');
select is((select j -> 'compliance' from r),
  '{"on_time": 4, "late": 1, "deadline_unknown": 0, "tasks_on_time": 1, "tasks_late": 1, "tasks_open": 3, "tasks_closed_unticked": 3}'::jsonb,
  'compliance: the stored on_time of each newest submission (a5''s day-only deadline is taken as the end of its day: ruling D-1); milestone '
  || 'tasks done by their due time, late, open, and closed without being ticked: the two the submission closed count neither on time nor late '
  || '(ruling F-1), and the one open after it (T11-a)');
select is((select jsonb_agg(jsonb_build_object('month', e ->> 'month', 'applications', (e ->> 'applications')::int) order by e ->> 'month')
           from r, jsonb_array_elements(j -> 'throughput' -> 'entries') e where e ->> 'stage' = 'submitted'),
  (select jsonb_agg(jsonb_build_object('month', m, 'applications', n) order by m)
   from (select to_char((now() - ago * interval '1 day') at time zone 'UTC', 'YYYY-MM') as m, count(*)::int as n
         from unnest(array[40, 20, 15, 14, 5]) ago group by 1) x),
  'throughput: the applications that entered submitted, per month (a1''s resubmission and t1 not counted)');
select is((select sum((e ->> 'applications')::int) filter (where e ->> 'stage' = 'awarded')
               || ',' || sum((e ->> 'applications')::int) filter (where e ->> 'stage' = 'declined')
               || ',' || sum((e ->> 'applications')::int) filter (where e ->> 'stage' = 'withdrawn')
               || ',' || sum((e ->> 'applications')::int) filter (where e ->> 'stage' = 'client_review')
           from r, jsonb_array_elements(j -> 'throughput' -> 'entries') e),
  '2,1,1,5', 'entries into awarded, declined, withdrawn and client review');
select is((select jsonb_object_agg(b ->> 'from' || '>' || (b ->> 'to'), b -> 'days') from r, jsonb_array_elements(j -> 'throughput' -> 'between') b),
  '{"eligibility_review>drafting": [], "drafting>internal_review": [], "internal_review>client_review": [], "drafting>submitted": [],
    "client_review>ready_to_submit": [0, 0, 0, 0, 0], "submitted>awarded": [12, 30], "submitted>declined": [12]}'::jsonb,
  'days between stages: a2 12 and a1 30 days from submitted to awarded, a3 12 to declined; none wrote here (bridge B5: grants_ops_bridge_analytics)');

-- ---------------------------------------------------------------- the filters

select is((select jsonb_build_object('awards', j -> 'awards', 'submitted', (j -> 'submitted') - 'by_month' - 'by_funder',
                                     'awarded_days', (select b -> 'days' from jsonb_array_elements(j -> 'throughput' -> 'between') b where b ->> 'to' = 'awarded'))
           from (select pg_temp.an('11111111-1111-1111-1111-111111111111', current_date - 9, current_date) as j) p),
  '{"awards": {"awarded": 1, "declined": 1, "withdrawn": 1, "cents": 4000000}, "submitted": {"cents": 0, "submissions": 1, "no_amount": 1}, "awarded_days": [12]}'::jsonb,
  'the last 10 days: a1''s award (10 days ago) and the submissions before them are out');
select is((select j - 'throughput' - 'submitted' from (select pg_temp.an('11111111-1111-1111-1111-111111111111', null, null, '33333333-3333-3333-3333-333333333333') as j) p),
  jsonb_build_object('workload', jsonb_build_array(jsonb_build_object('lead', '33333333-3333-3333-3333-333333333333', 'open_applications', 1,
                       'open_tasks', 2, 'overdue_tasks', 1, 'deadlines_14_days', 1)),
                     'awards', '{"awarded": 0, "declined": 1, "withdrawn": 0, "cents": 0}'::jsonb,
                     'compliance', '{"on_time": 1, "late": 0, "deadline_unknown": 0, "tasks_on_time": 1, "tasks_late": 1, "tasks_open": 2, "tasks_closed_unticked": 0}'::jsonb,
                     'excluded_test_rows', 0),
  'the lead filter: only the applications A leads (a3 and a6)');

-- ---------------------------------------------------------------- fix round 1 (review I1): a correction that changes the decision

-- an admin corrects a2's award (8 days ago) to a decline: the stage moves to declined with an event, now
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
insert into ids select 'o_a2b', grant_outcome_record(jsonb_build_object('submission_id', pg_temp.id('s_a2'), 'decision', 'declined',
    'decided_on', current_date - 8, 'notice_document_id', pg_temp.id('d_decline'), 'supersedes_id', pg_temp.id('o_a2'),
    'correction_note', 'The letter is a decline; the award was recorded on the wrong application.'));
reset role;
drop table r;
create temp table r as select pg_temp.an('11111111-1111-1111-1111-111111111111') as j;
grant select on r to authenticated;
set local role authenticated;
select is((select j -> 'awards' from r), '{"awarded": 1, "declined": 2, "withdrawn": 1, "cents": 15000000}'::jsonb,
  'awards: a2 counts once, as declined, at no amount');
select is((select jsonb_object_agg(b ->> 'to', b -> 'days') from r, jsonb_array_elements(j -> 'throughput' -> 'between') b
           where b ->> 'from' = 'submitted'),
  '{"awarded": [30], "declined": [12, 20]}'::jsonb,
  'days between stages: a2 counts once, under declined (20 days from its submission to the correction that moved it), never under awarded');
select is((select sum((e ->> 'applications')::int) filter (where e ->> 'stage' = 'awarded')
               || ',' || sum((e ->> 'applications')::int) filter (where e ->> 'stage' = 'declined')
           from r, jsonb_array_elements(j -> 'throughput' -> 'entries') e),
  '2,2', 'the stage entries keep the history: a2 entered awarded, then declined (the page says so)');

-- ---------------------------------------------------------------- stage 2 (re-review M2): a task reopened after the submission closed it

reset role;
update tasks t set done_at = null from grant_milestones g where g.id = pg_temp.id('m_unticked') and t.client_id = g.client_id and t.id = g.task_id;
set local role authenticated;
select is((select jsonb_build_array(j -> 'workload' -> 1, (j -> 'compliance') - 'on_time' - 'late' - 'deadline_unknown')
           from (select pg_temp.an('11111111-1111-1111-1111-111111111111') as j) p),
  jsonb_build_array(
    jsonb_build_object('lead', '44444444-4444-4444-4444-444444444444', 'open_applications', 1, 'open_tasks', 2, 'overdue_tasks', 1, 'deadlines_14_days', 0),
    '{"tasks_on_time": 1, "tasks_late": 1, "tasks_open": 4, "tasks_closed_unticked": 2}'::jsonb),
  'a5''s planned step reopened after the submission closed it counts as open, and overdue, again, as the page shows it');
reset role;

select * from finish();
rollback;
