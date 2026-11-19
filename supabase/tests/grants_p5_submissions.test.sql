begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(93);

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

-- Grant platform Phase 5 Task 9 (spec §5.6, §5.8, §5.9, §9.9, §9.10, D5-4; rulings T1-a, T2-b, T5-b): the recorded submission, the funder's
-- updates, and the stage guard's submitted rules (GR509). Every date counts from now() (ruling T5-b). Fixtures (superuser; rolled back):
-- agency 1: O owner, A admin, S1 staff (on Wx, the lead), S2 staff (on Wy), both assigned to client F (funding), U staff of the agency not
-- assigned to F; companies Xylo Farms (Wx; contacts cX, the primary one, and Dana) and Yarrow Mills (Wy, contact cY). Agency 2: O2 owner of
-- client G. P: signed in with a live session, member of no agency (the nearest a partner comes).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
  (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
          ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
          ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
  on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('Xylo Farms'), ('Yarrow Mills')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || left(name, 1) from companies;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'Dana' from companies where name = 'Xylo Farms';

create temp table fx as
select (select id from clients where name = 'F') as f,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Yarrow Mills') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy,
       (select id from contacts where first_name = 'Dana') as dana;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', (current_date + 60)::text, 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.', 'attachments', '[]'::jsonb) || p
$$;
grant execute on function pg_temp.rec(text, jsonb) to service_role;
-- the funder's deadline of the grants with a stated time: a day ago (ruling T5-b)
create temp table t as select now() - interval '1 day' as d;
grant select on t to authenticated, service_role;
create function pg_temp.d(p_after interval default '0') returns timestamptz language sql stable as $$ select t.d + p_after from t $$;
grant execute on function pg_temp.d(interval) to authenticated;
-- the submission of a version as Dana reports it: through Grants.gov two hours before the deadline, with its tracking number; p overrides
create function pg_temp.sub(p_version text, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('version_id', pg_temp.id(p_version), 'submitted_at', pg_temp.d('-2 hours'), 'submitted_tz', 'America/New_York',
           'submitted_by_name', 'Dana Xylo', 'channel', 'grants_gov', 'confirmation_number', 'GRANT12345678') || p
$$;
grant execute on function pg_temp.sub(text, jsonb) to authenticated;
-- the funder's word on a submission, an hour ago in its portal; p overrides any key
create function pg_temp.ev(p_submission text, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('submission_id', pg_temp.id(p_submission), 'kind', 'received', 'occurred_at', now() - interval '1 hour',
           'occurred_tz', 'America/New_York', 'channel', 'portal') || p
$$;
grant execute on function pg_temp.ev(text, jsonb) to authenticated;
create function pg_temp.stage(p_app text) returns text language sql stable as $$ select stage from grant_applications where id = pg_temp.id(p_app) $$;
create function pg_temp.last_event(p_app text) returns text language sql stable as $$
  select row(from_stage, to_stage, actor, note)::text from grant_application_events where application_id = pg_temp.id(p_app) order by id desc limit 1 $$;
create function pg_temp.told(p_key text) returns text[] language sql stable as $$
  select array_agg(user_id::text order by user_id) from notifications where engine_key like p_key || ':%' $$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select g, id from unnest(array['ga', 'gb', 'gc', 'gi', 'gn']) g, lateral grant_opportunity_upsert(pg_temp.rec(g));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'gd', id from grant_opportunity_upsert(pg_temp.rec('gd', '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'));
select set_config('app.grants_seed', '', true);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || a, grant_application_start(pg_temp.id('Wx'), pg_temp.id('g' || a)) from unnest(array['a', 'b', 'c', 'd', 'i', 'n']) a;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id(a), '44444444-4444-4444-4444-444444444444')
  from (values ('app_a'), ('app_b'), ('app_d'), ('app_i'), ('app_n')) v (a); -- app_c has no lead
reset role;

-- The customers' files: one per version, the signed approval form of each, a receipt, a funder letter and one still uploading, all of Xylo
-- Farms in Wx; Yarrow Mills' receipt in Wy.
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, v.company, 'business_document', v.name, 'application/pdf', 10, v.status, 'staff', f || '/' || gen_random_uuid()
  from fx, lateral (values (x, 'x-a-1.pdf', 'stored'), (x, 'x-b-1.pdf', 'stored'), (x, 'x-c-1.pdf', 'stored'), (x, 'x-d-1.pdf', 'stored'),
                           (x, 'x-i-1.pdf', 'stored'), (x, 'x-n-1.pdf', 'stored'), (x, 'x-fa-1.pdf', 'stored'), (x, 'x-fb-1.pdf', 'stored'),
                           (x, 'x-fc-1.pdf', 'stored'), (x, 'x-fd-1.pdf', 'stored'), (x, 'x-fi-1.pdf', 'stored'), (x, 'x-receipt-1.pdf', 'stored'),
                           (x, 'x-letter-1.pdf', 'stored'), (x, 'x-pending-1.pdf', 'pending'), (y, 'y-receipt-1.pdf', 'stored')) v (company, name, status);
insert into ids select 'd_' || regexp_replace(file_name, '-1.pdf$', ''), id from vault_documents;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select f, x, pg_temp.id('Wx'), d.id, 'other' from fx, vault_documents d where d.company_id = fx.x;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, y, pg_temp.id('Wy'), pg_temp.id('d_y-receipt'), 'other' from fx;

-- Each application on the outside track with a version registered three days ago and approved inside the agency (client_review); then the
-- client's signed form two days ago (ready_to_submit), except app_n's. Three of app_a's milestones: submit by, internal review, and client
-- documents (ticked three days ago).
update grant_applications set prep_track = 'outside', stage = 'drafting' where id in (select id from ids where name like 'app\_%');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v_' || a, grant_version_begin(pg_temp.id('app_' || a), pg_temp.id('d_x-' || a), 'outside_upload', null)
  from unnest(array['a', 'b', 'c', 'd', 'i', 'n']) a;
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v_' || a), repeat(n, 64), 100)
  from (values ('a', 'a'), ('b', 'b'), ('c', 'c'), ('d', 'd'), ('i', 'e'), ('n', 'f')) v (a, n);
reset role;
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select grant_version_internal_approve(pg_temp.id('v_' || a), null) from unnest(array['a', 'b', 'c', 'd', 'i', 'n']) a;
reset role;
update grant_application_versions set created_at = now() - interval '3 days' where id in (select id from ids where name like 'v\_%');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'ap_' || a, grant_client_approval_record(jsonb_build_object('version_id', pg_temp.id('v_' || a), 'decision', 'approved',
    'approver_contact_id', fx.dana, 'approver_name', 'Dana Xylo', 'approver_title', 'Owner', 'authority_confirmed', true,
    'method', 'signed_document', 'evidence_document_id', pg_temp.id('d_x-f' || a), 'client_decided_at', now() - interval '2 days',
    'client_decided_tz', 'America/Chicago'))
  from fx, unnest(array['a', 'b', 'c', 'd', 'i']) a;
insert into ids select 'm_submit', grant_milestone_add(pg_temp.id('app_a'), 'submit_by', pg_temp.d('-2 days'), 'America/New_York',
  '44444444-4444-4444-4444-444444444444');
insert into ids select 'm_internal', grant_milestone_add(pg_temp.id('app_a'), 'internal', pg_temp.d('-7 days'), 'America/New_York',
  '44444444-4444-4444-4444-444444444444');
insert into ids select 'm_docs', grant_milestone_add(pg_temp.id('app_a'), 'client_documents', pg_temp.d('-14 days'), 'America/New_York',
  '44444444-4444-4444-4444-444444444444');
reset role;
update tasks t set done_at = now() - interval '3 days' from grant_milestones m where m.id = pg_temp.id('m_docs') and t.client_id = m.client_id and t.id = m.task_id;
create function pg_temp.ms(p_milestone text) returns text language sql stable as $$
  select row(t.done_at, m.closed_by_submission_id)::text from grant_milestones m join tasks t on t.client_id = m.client_id and t.id = m.task_id
  where m.id = pg_temp.id(p_milestone) $$;
-- ga, gb and gd closed a day ago at a stated time in New York; gc's time is unknown (ruling T2-b: the deadline is private.grant_ops_deadline's)
update grant_opportunities o set close_at = t.d, close_tz = 'America/New_York', close_time_basis = 'stated',
                                 close_date = (t.d at time zone 'America/New_York')::date
  from t where o.id in (pg_temp.id('ga'), pg_temp.id('gb'), pg_temp.id('gd'));
select is((select array_agg(stage order by name) from grant_applications a join ids on ids.id = a.id and ids.name like 'app\_%'),
  array['ready_to_submit', 'ready_to_submit', 'ready_to_submit', 'ready_to_submit', 'ready_to_submit', 'client_review'],
  'five applications are ready to submit; app_n still waits for the client');

-- ---------------------------------------------------------------- recording a submission: what is refused

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a'))$$, '42501', null, 'unassigned staff of the agency cannot record one');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a'))$$, '42501', null, 'nor staff of another workspace in the same client account');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_n'))$$, 'GR505', null,
  'a version with no client approval in force: GR505');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', '{"confirmation_number": "  "}'))$$, 'GR508', null,
  'neither the funder''s confirmation number nor the receipt: GR508');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', '{"confirmation_number": "123-45-6789"}'))$$, 'CR020', null,
  'a confirmation number shaped like an SSN is refused by the sensitive guard');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', '{"note": "Her SSN 123-45-6789 is on the receipt."}'))$$, 'CR020', null,
  'and so is a note holding one');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', jsonb_build_object('confirmation_document_id', pg_temp.id('d_y-receipt'))))$$,
  '23503', null, 'a receipt of another workspace is refused (R1)');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', jsonb_build_object('confirmation_document_id', pg_temp.id('d_x-pending'))))$$,
  '55000', null, 'and a receipt not stored yet');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', '{"channel": "fax"}'))$$, '22023', null, 'a channel outside the list');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', jsonb_build_object('submitted_at', now() + interval '1 day')))$$, '22023', null,
  'a submission time in the future');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', jsonb_build_object('submitted_at', now() - interval '2 days 1 hour')))$$, '22008',
  'This submission is dated before the client approved this version. Check the date, time and zone on the receipt.',
  'a submission dated before the client''s approval (a person approves before anything is submitted)');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', '{"submitted_tz": "Mars/Base"}'))$$, '22023', null, 'a zone that does not exist (F2)');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', '{"submitted_at": "2026-13-45T00:00:00Z"}'))$$, '22023',
  'Enter when the funder accepted it, with its time zone, as the receipt shows.',
  'a time out of range is 22023, so 22008 only ever means "dated before the approval" (stage 2, T9 M1)');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', '{"submitted_by_name": "  "}'))$$, '22023', null,
  'the name of the client''s representative who submitted it (D5-4)');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', '{"requested_cents": 0}'))$$, '22023', null, 'an amount asked for of 0');
reset role;
update grant_applications set eligibility_decision = 'ineligible' where id = pg_temp.id('app_i');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_i'))$$, 'GR513', null, 'the latest eligibility decision INELIGIBLE: GR513');
reset role;
update grant_applications set eligibility_decision = null where id = pg_temp.id('app_i');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_client_approval_revoke(pg_temp.id('ap_i'), 'Dana withdrew the approval by email.');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_i'))$$, 'GR505', null,
  'a version whose client approval was revoked: GR505 (stage 2, T9 M7)');
reset role;
select is((select count(*) from grant_submissions), 0::bigint, 'the refusals recorded nothing');

-- ---------------------------------------------------------------- the submission: submitted, on time, the task done, owners and admins told

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 's_a1', grant_submission_record(pg_temp.sub('v_a',
                    '{"requested_cents": 25000000, "note": "Dana sent the Grants.gov receipt by email.", "test_data": true,
                      "submitted_by_party": "agency", "deadline_at": "2000-01-01T00:00:00Z"}'))$$,
  'the lead records the submission Dana made in Grants.gov');
reset role;
select is((select row(client_id, workspace_id, application_id, version_id, approval_id, submitted_at = pg_temp.d('-2 hours'), submitted_tz,
                      submitted_by_party, submitted_by_name, channel, confirmation_number, confirmation_document_id, requested_cents,
                      deadline_at = pg_temp.d(), deadline_tz, on_time, supersedes_id, note, test_data, recorded_by)::text
           from grant_submissions where id = pg_temp.id('s_a1')),
  (select row(f, pg_temp.id('Wx'), pg_temp.id('app_a'), pg_temp.id('v_a'), pg_temp.id('ap_a'), true, 'America/New_York', 'client', 'Dana Xylo',
              'grants_gov', 'GRANT12345678', null::bigint, 25000000::bigint, true, 'America/New_York', true, null::bigint,
              'Dana sent the Grants.gov receipt by email.', false, '44444444-4444-4444-4444-444444444444'::uuid)::text from fx),
  'the row: the client submitted it, the approval relied on, the funder''s deadline from the grant, on time a minute and more before it, live data '
  || '(the caller''s party, deadline and test_data are ignored)');
select is(pg_temp.stage('app_a'), 'submitted', 'the application is submitted');
select is(pg_temp.last_event('app_a'),
  row('ready_to_submit', 'submitted', '44444444-4444-4444-4444-444444444444'::uuid, 'Version 1 submitted by the client.')::text, 'with its event');
select is(pg_temp.ms('m_submit'), row(pg_temp.d('-2 hours'), null::bigint)::text,
  'the open "Submit by" task is done at the client''s submission time, not when it was recorded (final review Minor 2); the submission ticks it');
select is(pg_temp.ms('m_internal'), row(now(), pg_temp.id('s_a1'))::text,
  'the open internal review task is closed with the submission, and its milestone says the submission closed it (ruling F-1)');
select is(pg_temp.ms('m_docs'), row(now() - interval '3 days', null::bigint)::text, 'a milestone already done stays as it was');
select is(pg_temp.told('gops:submitted:' || pg_temp.id('s_a1')),
  array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333'], 'the owners and admins are told');
select is((select text from notifications where engine_key = 'gops:submitted:' || pg_temp.id('s_a1') || ':11111111-1111-1111-1111-111111111111'),
  'The client submitted version 1 of the Xylo Farms application for Rural business grant ga. Record what the funder says next.', 'in plain words');
select is((select after from audit_log where action = 'grant_submission.record' and object_id = pg_temp.id('s_a1')::text),
  jsonb_build_object('version_id', pg_temp.id('v_a'), 'approval_id', pg_temp.id('ap_a'), 'supersedes_id', null, 'channel', 'grants_gov',
                     'confirmation_document_id', null, 'on_time', true, 'stage', 'submitted',
                     'completed_task_ids', jsonb_build_array((select task_id from grant_milestones where id = pg_temp.id('m_submit'))),
                     'closed_milestones', 1),
  'audited, ids only');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a'))$$, '22023',
  'This application was submitted. A corrected submission names the submission it replaces.', 'a second submission must name the one it replaces');

-- ---------------------------------------------------------------- a corrected resubmission before the deadline

select lives_ok($$insert into ids select 's_a2', grant_submission_record(pg_temp.sub('v_a', jsonb_build_object('supersedes_id', pg_temp.id('s_a1'),
                    'submitted_at', pg_temp.d('-1 minute'), 'confirmation_number', null, 'confirmation_document_id', pg_temp.id('d_x-receipt'))))$$,
  'a corrected resubmission a minute before the deadline, with the receipt instead of a number, lives');
reset role;
select is((select row(supersedes_id, on_time, confirmation_number, confirmation_document_id)::text from grant_submissions where id = pg_temp.id('s_a2')),
  row(pg_temp.id('s_a1'), true, null::text, pg_temp.id('d_x-receipt'))::text, 'it replaces the first one and is on time');
select is(array[pg_temp.stage('app_a'),
                (select count(*) from grant_application_events where application_id = pg_temp.id('app_a') and to_stage = 'submitted')::text],
  array['submitted', '1'], 'the stage stays submitted, with no second event');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', jsonb_build_object('supersedes_id', pg_temp.id('s_a1'))))$$, 'P0002', null,
  'a submission already replaced is not replaced twice');

-- ---------------------------------------------------------------- late, and a deadline with no stated time

select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 's_b1', grant_submission_record(pg_temp.sub('v_b', jsonb_build_object('submitted_at', pg_temp.d('1 minute'))))$$,
  'an admin records a submission a minute after the deadline');
reset role;
select is((select row(deadline_at = pg_temp.d(), on_time)::text from grant_submissions where id = pg_temp.id('s_b1')), row(true, false)::text,
  'it is late');
select is(pg_temp.told('gops:submitted:' || pg_temp.id('s_b1')), array['11111111-1111-1111-1111-111111111111'],
  'the owner is told, not the admin who recorded it');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 's_c1', grant_submission_record(pg_temp.sub('v_c'))$$, 'a submission on a grant whose time is unknown');
reset role;
select is((select row(deadline_at, deadline_tz, deadline_day_end, on_time)::text from grant_submissions where id = pg_temp.id('s_c1')),
  row(((current_date + 60) + time '23:59:59') at time zone 'America/New_York', 'America/New_York', true, true)::text,
  'its deadline is taken as the end of its day in New York (no zone stated), marked so, and it is on time (stage 2, ruling D-1)');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', jsonb_build_object('supersedes_id', pg_temp.id('s_b1'))))$$, 'P0002', null,
  'a submission of another application is never replaced');
select lives_ok($$insert into ids select 's_d1', grant_submission_record(pg_temp.sub('v_d', '{"test_data": false}'))$$,
  'a submission on a test-data grant');
reset role;
select is((select row(s.test_data, left(n.text, 11))::text from grant_submissions s
           join notifications n on n.engine_key = 'gops:submitted:' || s.id || ':11111111-1111-1111-1111-111111111111' where s.id = pg_temp.id('s_d1')),
  row(true, 'Test data: ')::text, 'is test data (C-8), and its notice says so');

-- ---------------------------------------------------------------- the stage guard (spec §5.8), whoever moves the stage

select throws_ok($$update grant_applications set stage = 'ready_to_submit' where id = pg_temp.id('app_b')$$, 'GR509',
  'This application has not been submitted yet.',
  'the database owner cannot move a submitted application back to ready to submit');
select is(pg_temp.stage('app_b'), 'submitted', 'it stays submitted');

-- ---------------------------------------------------------------- funder updates: what is refused

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1'))$$, '42501', null, 'unassigned staff cannot record a funder update');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1', '{"kind": "won"}'))$$, '22023', null,
  'a kind outside the list (an award is an outcome)');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1', '{"channel": "fax"}'))$$, '22023', null, 'a channel outside the list');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1', jsonb_build_object('occurred_at', now() + interval '1 day')))$$, '22023', null,
  'an update in the future');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1', jsonb_build_object('document_id', pg_temp.id('d_y-receipt'))))$$, '23503', null,
  'a message saved in another workspace (R1)');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1', '{"summary": "They quoted her SSN 123-45-6789."}'))$$, 'CR020', null,
  'a summary never holds a sensitive number');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_a1', '{"kind": "rejected_technical"}'))$$, '22023', null,
  'a technical rejection of a submission already replaced');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1', jsonb_build_object('follow_up_due_at', now() - interval '2 days')))$$, 'GR519',
  'The follow-up date is before the client submitted the application. Choose a date after the submission.',
  'a follow-up dated before the submission: GR519 (stage 2, T9 M3)');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1'))$$, '42501', null,
  'nor staff of another workspace in the same client account (stage 2, T9 M7)');
reset role;
update grant_workspaces set status = 'archived' where id = pg_temp.id('Wx');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1'))$$, 'GR014', null, 'an archived workspace takes no funder update: GR014');
reset role;
update grant_workspaces set status = 'active', primary_contact_id = null where id = pg_temp.id('Wx');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_b1', jsonb_build_object('follow_up_due_at', now() + interval '5 days')))$$, 'P0002', null,
  'a follow-up on a workspace with no primary contact: P0002 (the task has no contact to go on)');
reset role;
update grant_workspaces set primary_contact_id = (select cx from fx) where id = pg_temp.id('Wx');
select is((select count(*) from grant_funder_events), 0::bigint, 'the refusals recorded nothing');

-- ---------------------------------------------------------------- an update with a follow-up date: a milestone for the lead

set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 'e_b1', grant_funder_event_record(pg_temp.ev('s_b1', jsonb_build_object('kind', 'information_requested',
                    'channel', 'email', 'summary', 'The funder asks for the 2025 balance sheet.', 'document_id', pg_temp.id('d_x-letter'),
                    'follow_up_due_at', now() + interval '5 days', 'test_data', true)))$$,
  'an admin records the funder''s request for information, with a follow-up date');
reset role;
select is((select row(client_id, workspace_id, application_id, submission_id, kind, occurred_at = now() - interval '1 hour', occurred_tz, channel,
                      summary, document_id, follow_up_due_at = now() + interval '5 days', test_data, recorded_by)::text
           from grant_funder_events where id = pg_temp.id('e_b1')),
  (select row(f, pg_temp.id('Wx'), pg_temp.id('app_b'), pg_temp.id('s_b1'), 'information_requested', true, 'America/New_York', 'email',
              'The funder asks for the 2025 balance sheet.', pg_temp.id('d_x-letter'), true, false, '33333333-3333-3333-3333-333333333333'::uuid)::text
   from fx),
  'the row as recorded, live data (the caller''s test_data is ignored)');
select is((select row(m.kind, m.label, m.due_tz, t.title, t.assignee_user_id, t.due_at = now() + interval '5 days', t.contact_id, t.done_at)::text
           from grant_funder_events e join grant_milestones m on m.workspace_id = e.workspace_id and m.id = e.follow_up_milestone_id
           join tasks t on t.client_id = m.client_id and t.id = m.task_id where e.id = pg_temp.id('e_b1')),
  (select row('follow_up', null::text, 'America/New_York', 'Grant milestone: funder follow-up', '44444444-4444-4444-4444-444444444444'::uuid, true, cx,
              null::timestamptz)::text from fx),
  'a follow-up milestone task for the lead, due then, its title naming no grant or company');
select is(pg_temp.stage('app_b'), 'submitted', 'the stage stays submitted');
select is((select text from notifications where engine_key = 'gops:funder_follow_up:' || pg_temp.id('e_b1') || ':44444444-4444-4444-4444-444444444444'),
  'The funder''s update on the Xylo Farms application for Rural business grant gb needs a follow-up. Your task is on the application.',
  'the follow-up''s assignee is told');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'e_c1', grant_funder_event_record(pg_temp.ev('s_c1', jsonb_build_object('kind', 'information_requested',
                    'follow_up_due_at', now() + interval '3 days')))$$, 'staff record an update on an application with no lead');
reset role;
select is((select t.assignee_user_id from grant_funder_events e join grant_milestones m on m.workspace_id = e.workspace_id and m.id = e.follow_up_milestone_id
           join tasks t on t.client_id = m.client_id and t.id = m.task_id where e.id = pg_temp.id('e_c1')),
  '44444444-4444-4444-4444-444444444444'::uuid, 'with no lead, the follow-up is the recorder''s (ruling T1-a)');

-- ---------------------------------------------------------------- a technical rejection: back to ready to submit, the approval in force

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'e_a1', grant_funder_event_record(pg_temp.ev('s_a2', '{"kind": "rejected_technical",
                    "summary": "Grants.gov rejected the package: a required form is missing."}'))$$,
  'the lead records Grants.gov''s technical rejection of the newest submission');
reset role;
select is(pg_temp.stage('app_a'), 'ready_to_submit', 'the application is back at ready to submit');
select is(pg_temp.last_event('app_a'),
  row('submitted', 'ready_to_submit', '44444444-4444-4444-4444-444444444444'::uuid,
      'The funder turned back the submission for a technical problem. The client fixes it and submits it again.')::text, 'with its event');
select is(private.grant_version_approved(pg_temp.id('v_a')), pg_temp.id('ap_a'), 'the client''s approval of the unchanged version stays in force');
select is(pg_temp.told('gops:funder_rejected:' || pg_temp.id('e_a1')),
  array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333'], 'the owners and admins are told');
select is((select after from audit_log where action = 'grant_funder_event.record' and object_id = pg_temp.id('e_a1')::text),
  jsonb_build_object('submission_id', pg_temp.id('s_a2'), 'kind', 'rejected_technical', 'document_id', null, 'follow_up_milestone_id', null,
                     'stage', 'ready_to_submit'),
  'audited, ids only');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_funder_event_record(pg_temp.ev('s_a2', '{"kind": "rejected_technical"}'))$$, '22023', null,
  'a second technical rejection once it is back at ready to submit');
reset role;
-- an admin records a rejection of the test-data application: its lead is told too, and the notice says it is test data (stage 2, T9 M7)
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
insert into ids select 'e_d1', grant_funder_event_record(pg_temp.ev('s_d1', '{"kind": "rejected_technical"}'));
reset role;
select is(pg_temp.told('gops:funder_rejected:' || pg_temp.id('e_d1')),
  array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444'],
  'the lead and the owner are told, not the admin who recorded it');
select is((select text from notifications where engine_key = 'gops:funder_rejected:' || pg_temp.id('e_d1') || ':44444444-4444-4444-4444-444444444444'),
  'Test data: The funder turned back the submission of the Xylo Farms application for TEST DATA: Rural business grant for a technical problem. '
  || 'The client fixes it and submits it again; record the new submission when they have.', 'a test-data funder update says so (C-8)');
select throws_ok($$update grant_applications set stage = 'submitted' where id = pg_temp.id('app_a')$$, 'GR509', null,
  'the database owner cannot mark it submitted without recording the submission');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_submission_record(pg_temp.sub('v_a', jsonb_build_object('submitted_at', pg_temp.d('2 hours'))))$$, '22023',
  'This application was submitted. A corrected submission names the submission it replaces.',
  'the resubmission names the rejected one, so one submission counts per application (Review Focus 4)');
select lives_ok($$insert into ids select 's_a3', grant_submission_record(pg_temp.sub('v_a', jsonb_build_object('supersedes_id', pg_temp.id('s_a2'),
                    'submitted_at', pg_temp.d('2 hours'))))$$, 'the client fixes it and submits again, replacing the rejected one');
reset role;
select is(array[pg_temp.stage('app_a'), (select on_time::text from grant_submissions where id = pg_temp.id('s_a3'))], array['submitted', 'false'],
  'submitted again, after the deadline');

-- ---------------------------------------------------------------- who reads (the five-role read test)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(array[(select count(*) from grant_submissions), (select count(*) from grant_funder_events)], array[6, 4]::bigint[],
  'staff on the workspace read its submissions and funder updates');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_submissions), 0::bigint, 'unassigned staff of the agency read no submission');
select is((select count(*) from grant_funder_events), 0::bigint, 'nor a funder update');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_submissions), 0::bigint, 'staff of another workspace in the same client account read no submission');
select is((select count(*) from grant_funder_events), 0::bigint, 'nor a funder update');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_submissions), 0::bigint, 'a member of another agency reads no submission');
select is((select count(*) from grant_funder_events), 0::bigint, 'nor a funder update');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_submissions), 0::bigint, 'a signed-in person of no agency (a partner) reads no submission');
select is((select count(*) from grant_funder_events), 0::bigint, 'nor a funder update');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_submissions$$, '42501', null, 'anonymous callers read no submission');
select throws_ok($$select count(*) from grant_funder_events$$, '42501', null, 'nor a funder update');
reset role;

select is(array[has_function_privilege('anon', 'public.grant_submission_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_submission_record(jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_funder_event_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_funder_event_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_ops_stage_guard()', 'execute')],
  array[false, true, false, true, false], 'members record submissions and funder updates; the guard is the trigger''s only');

-- ---------------------------------------------------------------- a day-only deadline already past (stage 2, ruling D-1)

-- gc's close date moves to two days ago in New York, still with no time; the corrected resubmission an hour ago is after that day's end
update grant_opportunities set close_date = (now() at time zone 'America/New_York')::date - 2 where id = pg_temp.id('gc');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 's_c2', grant_submission_record(pg_temp.sub('v_c', jsonb_build_object('supersedes_id', pg_temp.id('s_c1'),
                    'submitted_at', now() - interval '1 hour')))$$, 'a corrected resubmission on the day-only deadline');
reset role;
select is((select row(deadline_at, deadline_day_end, on_time)::text from grant_submissions where id = pg_temp.id('s_c2')),
  row((((now() at time zone 'America/New_York')::date - 2) + time '23:59:59') at time zone 'America/New_York', true, false)::text,
  'is late: the deadline ended at 23:59:59 New York time on its day');

-- ---------------------------------------------------------------- deleting the client (baseline B2: no key that blocks a cascade)

select is(pg_temp.ms('m_internal'), row(now(), pg_temp.id('s_a1'))::text, 'the corrected and repeated submissions left the closed milestone as it was');
-- the key from a milestone to the submission that closed it empties only that column (final review re-review M3)
select is((select row(c.confrelid::regclass::text, c.confdeltype,
                      (select array_agg(a.attname::text) from unnest(c.confdelsetcols) k join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k))::text
           from pg_constraint c where c.conrelid = 'public.grant_milestones'::regclass and c.conname = 'grant_milestones_closed_by_submission_fkey'),
  row('grant_submissions', 'n', array['closed_by_submission_id'])::text,
  'grant_milestones.closed_by_submission_id references grant_submissions on delete set null (closed_by_submission_id)');
-- the kept-documents guard (F5) is tested in grants_retention.test.sql; here only the keys of the cascade are
select set_config('app.grant_disposing', 'on', true);
select lives_ok($$delete from clients where id = (select f from fx)$$,
  'deleting the client whose application has submissions and a milestone closed by one works');
select set_config('app.grant_disposing', '', true);

select * from finish();
rollback;
