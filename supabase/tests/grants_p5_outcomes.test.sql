begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(89);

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

-- Grant platform Phase 5 Task 10 (spec §5.7, §5.8, §5.9, §9.11, §9.12, D5-8; P12 §4.3.2; rulings T1-a, T5-b): the funder's decision, its
-- corrections, the closeout and the retention event dates it sets, and the stage guard's outcome rule (GR510). Every date counts from now()
-- (ruling T5-b). Fixtures (superuser; rolled back): agency 1: O owner, A admin, S1 staff (on Wx, the lead), S2 staff (on Wy), both assigned to
-- client F (funding), U staff of the agency not assigned to F; companies Xylo Farms (Wx; contacts cX, the primary one, and Dana) and Yarrow
-- Mills (Wy, contact cY). Agency 2: O2 owner of client G. P: signed in with a live session, member of no agency (the nearest a partner comes).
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
select (select id from clients where name = 'F') as f, (select agency_id from clients where name = 'F') as agency,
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
-- the funder's award of a submission as its letter says it, dated yesterday; p overrides any key
create function pg_temp.out(p_submission text, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('submission_id', pg_temp.id(p_submission), 'decision', 'awarded', 'decided_on', current_date - 1,
           'notice_document_id', pg_temp.id('d_x-award'), 'amount_awarded_cents', 15000000) || p
$$;
grant execute on function pg_temp.out(text, jsonb) to authenticated;
create function pg_temp.stage(p_app text) returns text language sql stable as $$ select stage from grant_applications where id = pg_temp.id(p_app) $$;
create function pg_temp.last_event(p_app text) returns text language sql stable as $$
  select row(from_stage, to_stage, actor, note)::text from grant_application_events where application_id = pg_temp.id(p_app) order by id desc limit 1 $$;
create function pg_temp.told(p_key text) returns text[] language sql stable as $$
  select array_agg(user_id::text order by user_id) from notifications where engine_key like p_key || ':%' $$;
-- the application's outcome: the newest row nothing supersedes (spec §5.7)
create function pg_temp.outcome(p_app text) returns bigint language sql stable as $$
  select o.id from grant_outcomes o where o.application_id = pg_temp.id(p_app)
    and not exists (select 1 from grant_outcomes n where n.supersedes_id = o.id) order by o.id desc limit 1 $$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select g, id from unnest(array['ga', 'gb', 'gc', 'ge']) g, lateral grant_opportunity_upsert(pg_temp.rec(g));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'gd', id from grant_opportunity_upsert(pg_temp.rec('gd', '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'));
select set_config('app.grants_seed', '', true);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || a, grant_application_start(pg_temp.id('Wx'), pg_temp.id('g' || a)) from unnest(array['a', 'b', 'c', 'd', 'e']) a;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id(a), '44444444-4444-4444-4444-444444444444')
  from (values ('app_a'), ('app_b'), ('app_d')) v (a); -- app_c has no lead
reset role;

-- The customers' files, of Xylo Farms in Wx: one per version, the signed approval form of each, the award and decline letters, the reviewer
-- comments, the closeout letter, one still uploading, and grant evidence the retention rules keep; Yarrow Mills' letter in Wy.
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, v.company, v.class, v.name, 'application/pdf', 10, v.status, 'staff', f || '/' || gen_random_uuid()
  from fx, lateral (values (x, 'business_document', 'x-a-1.pdf', 'stored'), (x, 'business_document', 'x-b-1.pdf', 'stored'),
                           (x, 'business_document', 'x-c-1.pdf', 'stored'), (x, 'business_document', 'x-d-1.pdf', 'stored'),
                           (x, 'business_document', 'x-fa-1.pdf', 'stored'), (x, 'business_document', 'x-fb-1.pdf', 'stored'),
                           (x, 'business_document', 'x-fc-1.pdf', 'stored'), (x, 'business_document', 'x-fd-1.pdf', 'stored'),
                           (x, 'business_document', 'x-award-1.pdf', 'stored'), (x, 'business_document', 'x-decline-1.pdf', 'stored'),
                           (x, 'business_document', 'x-comments-1.pdf', 'stored'), (x, 'business_document', 'x-closeout-1.pdf', 'stored'),
                           (x, 'business_document', 'x-pending-1.pdf', 'pending'), (x, 'grant_evidence', 'x-evidence-1.pdf', 'stored'),
                           (y, 'business_document', 'y-letter-1.pdf', 'stored')) v (company, class, name, status);
insert into ids select 'd_' || regexp_replace(file_name, '-1.pdf$', ''), id from vault_documents;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select f, x, pg_temp.id('Wx'), d.id, 'other' from fx, vault_documents d where d.company_id = fx.x;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, y, pg_temp.id('Wy'), pg_temp.id('d_y-letter'), 'other' from fx;

-- app_a to app_d on the outside track: a version registered three days ago, approved inside the agency, the client's signed form two days ago,
-- and the submission Dana made a day ago. app_e is still being looked at.
update grant_applications set prep_track = 'outside', stage = 'drafting' where id in (select id from ids where name in ('app_a', 'app_b', 'app_c', 'app_d'));
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v_' || a, grant_version_begin(pg_temp.id('app_' || a), pg_temp.id('d_x-' || a), 'outside_upload', null)
  from unnest(array['a', 'b', 'c', 'd']) a;
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v_' || a), repeat(a, 64), 100) from unnest(array['a', 'b', 'c', 'd']) a;
reset role;
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select grant_version_internal_approve(pg_temp.id('v_' || a), null) from unnest(array['a', 'b', 'c', 'd']) a;
reset role;
update grant_application_versions set created_at = now() - interval '3 days' where id in (select id from ids where name like 'v\_%');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_client_approval_record(jsonb_build_object('version_id', pg_temp.id('v_' || a), 'decision', 'approved',
    'approver_contact_id', fx.dana, 'approver_name', 'Dana Xylo', 'approver_title', 'Owner', 'authority_confirmed', true,
    'method', 'signed_document', 'evidence_document_id', pg_temp.id('d_x-f' || a), 'client_decided_at', now() - interval '2 days',
    'client_decided_tz', 'America/Chicago'))
  from fx, unnest(array['a', 'b', 'c', 'd']) a;
insert into ids select 's_' || a, grant_submission_record(jsonb_build_object('version_id', pg_temp.id('v_' || a), 'submitted_at', now() - interval '1 day',
    'submitted_tz', 'America/New_York', 'submitted_by_name', 'Dana Xylo', 'channel', 'grants_gov', 'confirmation_number', 'GRANT' || a))
  from unnest(array['a', 'b', 'c', 'd']) a;
reset role;
select is((select array_agg(stage order by name) from grant_applications a join ids on ids.id = a.id and ids.name like 'app\_%'),
  array['submitted', 'submitted', 'submitted', 'submitted', 'eligibility_review'], 'four applications are submitted; app_e is still in eligibility review');

-- ---------------------------------------------------------------- recording a decision: what is refused

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a'))$$, '42501', null, 'unassigned staff of the agency cannot record one');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a'))$$, '42501', null, 'nor staff of another workspace in the same client account');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', '{"notice_document_id": null}'))$$, 'GR510',
  'Attach the funder''s notice (the award or decline letter or email).', 'an award without the funder''s notice: GR510');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_b', '{"decision": "declined", "notice_document_id": null, "amount_awarded_cents": null}'))$$,
  'GR510', null, 'and a decline without it');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', '{"amount_awarded_cents": null}'))$$, 'GR511', 'Enter the amount awarded.',
  'an award without the amount: GR511');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', '{"amount_awarded_cents": 0}'))$$, 'GR511', null, 'or with an amount of 0');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('notice_document_id', pg_temp.id('d_y-letter'))))$$, '23503', null,
  'a notice of another workspace is refused (R1)');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('notice_document_id', pg_temp.id('d_x-pending'))))$$, '55000', null,
  'and a notice not stored yet');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', '{"decision": "won"}'))$$, '22023', null, 'a decision outside the list');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('decided_on', current_date + 2)))$$, '22008', null,
  'a decision dated in the future');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('period_start', current_date, 'period_end', current_date - 1)))$$,
  '22023', null, 'an award period that ends before it starts');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', '{"award_number": "123-45-6789"}'))$$, 'CR020', null,
  'an award number shaped like an SSN is refused by the sensitive guard');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', '{"feedback_summary": "The reviewer quoted her SSN 123-45-6789."}'))$$, 'CR020', null,
  'and so is feedback holding one');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', '{"correction_note": "Nothing is being corrected here."}'))$$, '22023', null,
  'a correction note only goes with a correction');
reset role;
-- stage 2 (T10 M3): an archived workspace, and a first decision on an application no longer at submitted
update grant_workspaces set status = 'archived' where id = pg_temp.id('Wx');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a'))$$, 'GR014', null, 'an archived workspace takes no decision: GR014');
reset role;
update grant_workspaces set status = 'active' where id = pg_temp.id('Wx');
set local session_replication_role = replica; -- as a technical rejection leaves it, past the guard
update grant_applications set stage = 'ready_to_submit' where id = pg_temp.id('app_b');
set local session_replication_role = origin;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_b'))$$, 'GR509', 'This application has not been submitted yet.',
  'a first decision on an application not at submitted: GR509');
reset role;
set local session_replication_role = replica;
update grant_applications set stage = 'submitted' where id = pg_temp.id('app_b');
set local session_replication_role = origin;
select throws_ok($$update grant_applications set stage = 'awarded' where id = pg_temp.id('app_a')$$, 'GR510', null,
  'the database owner cannot mark a submitted application awarded without recording the decision (spec §5.8)');
select set_config('app.grant_ops_move', 'awarded:' || pg_temp.id('app_a'), true);
select throws_ok($$update grant_applications set stage = 'awarded' where id = pg_temp.id('app_a')$$, 'GR510', null,
  'nor with the writer''s flag set but no award written in this transaction (the guard''s other leg, stage 2 T10 M3)');
select set_config('app.grant_ops_move', '', true);
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_closeout_record(jsonb_build_object('application_id', pg_temp.id('app_a'), 'final_report_on', current_date - 1))$$,
  'GR517', 'A closeout needs the award recorded first.', 'a closeout before the award is recorded: GR517');
reset role;
select is((select count(*) from grant_outcomes) + (select count(*) from grant_closeouts), 0::bigint, 'the refusals recorded nothing');

-- ---------------------------------------------------------------- the award: awarded, its event, owners, admins and the lead told

set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 'o_a1', grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('award_number', 'RBDG-2026-0042',
                    'period_start', current_date, 'period_end', current_date + 365, 'match_required_cents', 500000,
                    'feedback_summary', 'Strong local need; the budget narrative was thin.', 'feedback_score_text', '82 of 100',
                    'feedback_document_id', pg_temp.id('d_x-comments'), 'test_data', true)))$$,
  'an admin records the award from the funder''s letter');
reset role;
select is((select row(client_id, workspace_id, application_id, submission_id, decision, decided_on, notice_document_id, amount_awarded_cents, award_number,
                      period_start, period_end, match_required_cents, feedback_summary, feedback_document_id, supersedes_id, correction_note, test_data,
                      recorded_by)::text
           from grant_outcomes where id = pg_temp.id('o_a1')),
  (select row(f, pg_temp.id('Wx'), pg_temp.id('app_a'), pg_temp.id('s_a'), 'awarded', current_date - 1, pg_temp.id('d_x-award'), 15000000::bigint,
              'RBDG-2026-0042', current_date, current_date + 365, 500000::bigint, 'Strong local need; the budget narrative was thin.',
              pg_temp.id('d_x-comments'), null::bigint, null::text, false, '33333333-3333-3333-3333-333333333333'::uuid)::text from fx),
  'the row as the letter gives it, live data (the caller''s test_data is ignored)');
select is((select array[feedback_score_text, pg_typeof(feedback_score_text)::text] from grant_outcomes where id = pg_temp.id('o_a1')),
  array['82 of 100', 'text'], 'the score is stored as the funder wrote it, never turned into a number');
select is(pg_temp.stage('app_a'), 'awarded', 'the application is awarded');
select is(pg_temp.last_event('app_a'),
  row('submitted', 'awarded', '33333333-3333-3333-3333-333333333333'::uuid, 'The funder awarded the grant.')::text, 'with its event');
select is(pg_temp.told('gops:outcome:' || pg_temp.id('o_a1')),
  array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444'], 'the owner and the lead are told (not the admin who recorded it)');
select is((select text from notifications where engine_key = 'gops:outcome:' || pg_temp.id('o_a1') || ':44444444-4444-4444-4444-444444444444'),
  'The funder awarded the Xylo Farms application for Rural business grant ga. Add the reporting dates.', 'in plain words, with the next step');
select is((select after from audit_log where action = 'grant_outcome.record' and object_id = pg_temp.id('o_a1')::text),
  jsonb_build_object('submission_id', pg_temp.id('s_a'), 'decision', 'awarded', 'notice_document_id', pg_temp.id('d_x-award'),
                     'feedback_document_id', pg_temp.id('d_x-comments'), 'supersedes_id', null, 'stage', 'awarded'),
  'audited, ids only');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a'))$$, '22023',
  'This application has a decision. A correction names the decision it corrects.', 'a second decision without naming the one it corrects: 22023');

-- ---------------------------------------------------------------- a decline, a withdrawal, a test-data award

-- app_b's lead is S2, who no longer works on this customer's grants here (still in the client account): no lead (ruling T1-a, fix M2)
reset role;
update grant_applications set lead_user_id = '66666666-6666-6666-6666-666666666666' where id = pg_temp.id('app_b');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'o_b1', grant_outcome_record(pg_temp.out('s_b', jsonb_build_object('decision', 'declined',
                    'notice_document_id', pg_temp.id('d_x-decline'), 'amount_awarded_cents', 9900, 'feedback_score_text', '61/100 (cut-off 75)')))$$,
  'staff record the decline with its letter');
reset role;
select is((select row(decision, amount_awarded_cents, feedback_score_text)::text from grant_outcomes where id = pg_temp.id('o_b1')),
  row('declined', null::bigint, '61/100 (cut-off 75)')::text, 'a decline holds no amount awarded');
select is(array[pg_temp.stage('app_b'), pg_temp.last_event('app_b')],
  array['declined', row('submitted', 'declined', '44444444-4444-4444-4444-444444444444'::uuid, 'The funder declined the application.')::text],
  'the application is declined, with its event');
select is(pg_temp.told('gops:outcome:' || pg_temp.id('o_b1')),
  array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333'],
  'the owners and admins are told; a lead who no longer works on this customer''s grants is not (T1-a), nor the recorder');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'o_c1', grant_outcome_record(jsonb_build_object('submission_id', pg_temp.id('s_c'), 'decision', 'withdrawn',
                    'decided_on', current_date))$$,
  'a withdrawal after submitting needs no notice');
reset role;
select is(array[pg_temp.stage('app_c'), (select text from notifications
                                         where engine_key = 'gops:outcome:' || pg_temp.id('o_c1') || ':11111111-1111-1111-1111-111111111111')],
  array['withdrawn', 'The client withdrew the Xylo Farms application for Rural business grant gc after submitting it.'],
  'the application is withdrawn and the owner told');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'o_d1', grant_outcome_record(pg_temp.out('s_d'))$$, 'an award on a test-data grant');
reset role;
select is((select row(o.test_data, left(n.text, 11))::text from grant_outcomes o
           join notifications n on n.engine_key = 'gops:outcome:' || o.id || ':11111111-1111-1111-1111-111111111111' where o.id = pg_temp.id('o_d1')),
  row(true, 'Test data: ')::text, 'is test data (C-8), and its notice says so');

-- ---------------------------------------------------------------- corrections: owners and admins only, a new row

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('supersedes_id', pg_temp.id('o_a1'), 'amount_awarded_cents', 14000000,
                    'correction_note', 'The letter says $140,000, not $150,000.')))$$, 'GR004', null, 'staff cannot correct a decision');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('supersedes_id', pg_temp.id('o_a1'))))$$, '22023', null,
  'a correction says why');
select lives_ok($$insert into ids select 'o_a2', grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('supersedes_id', pg_temp.id('o_a1'),
                    'amount_awarded_cents', 14000000, 'correction_note', 'The letter says $140,000, not $150,000.')))$$,
  'an admin corrects the amount awarded');
reset role;
select is(array[pg_temp.outcome('app_a'), (select amount_awarded_cents from grant_outcomes where id = pg_temp.outcome('app_a')),
                (select count(*) from grant_outcomes where application_id = pg_temp.id('app_a'))],
  array[pg_temp.id('o_a2'), 14000000, 2]::bigint[], 'the correction is a new row, and the newest row nothing supersedes is the outcome');
select is(array[pg_temp.stage('app_a'),
                (select count(*) from grant_application_events where application_id = pg_temp.id('app_a') and to_stage = 'awarded')::text],
  array['awarded', '1'], 'the stage stays awarded, with no second event');
select is((select after ->> 'supersedes_id' from audit_log where action = 'grant_outcome.correct' and object_id = pg_temp.id('o_a2')::text),
  pg_temp.id('o_a1')::text, 'audited as a correction');
select is((select text from notifications where engine_key = 'gops:outcome:' || pg_temp.id('o_a2') || ':44444444-4444-4444-4444-444444444444'),
  'Corrected: The details of the funder''s decision on the Xylo Farms application for Rural business grant ga changed. The decision is the same.',
  'a correction that keeps the decision does not repeat the award''s next step (stage 2, T10 M4)');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('supersedes_id', pg_temp.id('o_a1'),
                    'correction_note', 'Correcting the first row again.')))$$, 'P0002', null, 'a decision already corrected is not corrected twice');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$insert into ids select 'o_c2', grant_outcome_record(jsonb_build_object('submission_id', pg_temp.id('s_c'), 'decision', 'declined',
                    'decided_on', current_date - 1, 'notice_document_id', pg_temp.id('d_x-decline'), 'supersedes_id', pg_temp.id('o_c1'),
                    'correction_note', 'The funder declined it before the client withdrew.'))$$,
  'the owner corrects a withdrawal to a decline');
reset role;
select is(array[pg_temp.stage('app_c'), pg_temp.last_event('app_c')],
  array['declined', row('withdrawn', 'declined', '11111111-1111-1111-1111-111111111111'::uuid,
                        'Decision corrected. The funder declined the application.')::text],
  'the stage follows the corrected decision, with its event');
-- an award corrected to a decline before any closeout (stage 2, T10 M3)
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 'o_d2', grant_outcome_record(jsonb_build_object('submission_id', pg_temp.id('s_d'), 'decision', 'declined',
                    'decided_on', current_date - 1, 'notice_document_id', pg_temp.id('d_x-decline'), 'supersedes_id', pg_temp.id('o_d1'),
                    'correction_note', 'The award letter was sent in error; the funder declined it.'))$$,
  'an admin corrects an award to a decline');
reset role;
select is(array[pg_temp.stage('app_d'), pg_temp.last_event('app_d'), pg_temp.outcome('app_d')::text],
  array['declined', row('awarded', 'declined', '33333333-3333-3333-3333-333333333333'::uuid,
                        'Decision corrected. The funder declined the application.')::text, pg_temp.id('o_d2')::text],
  'the award moves to declined, with its event, and the decline is the outcome');

-- ---------------------------------------------------------------- append-only: no role changes or deletes a decision

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$update grant_outcomes set amount_awarded_cents = 1 where id = pg_temp.id('o_a2')$$, '42501', null, 'an owner cannot change a decision');
reset role;
set local role service_role;
select throws_ok($$delete from grant_outcomes where id = pg_temp.id('o_a2')$$, '42501', null, 'nor can the service role delete one');
reset role;
select throws_ok($$update grant_outcomes set amount_awarded_cents = 1 where id = pg_temp.id('o_a2')$$, '42501', null,
  'nor the database owner the API runs as change one');
select throws_ok($$delete from grant_outcomes where id = pg_temp.id('o_a2')$$, '42501', null, 'or delete one');
select throws_ok($$truncate grant_outcomes$$, '42501', null, 'or truncate the table');
select is((select amount_awarded_cents from grant_outcomes where id = pg_temp.id('o_a2')), 14000000::bigint, 'the decision is as it was');

-- ---------------------------------------------------------------- closeout: the retention event dates, through the retention writer

-- The owner's rules (P12 §4.3.2): 36 months from the final financial report and 12 from the award closeout, assigned to app_a with their
-- dates not known yet; a custom-date rule on app_a; app_b's own final-report rule with its date.
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'P_report', grant_retention_policy_save(agency, null, 'Federal awards', 'federal', '2 CFR 200.334', null, 36,
  'final_financial_report', 'all', null, true) from fx;
insert into ids select 'P_close', grant_retention_policy_save(agency, null, 'Funder terms', 'funder', null, null, 12, 'award_closeout', 'all', null, true) from fx;
insert into ids select 'P_custom', grant_retention_policy_save(agency, null, 'Agency rule', 'agency', null, null, 12, 'custom_date', 'all', null, true) from fx;
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_report'), null, null, true, pg_temp.id('app_a'));
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_close'), null, null, true, pg_temp.id('app_a'));
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_custom'), null, '2020-01-01', true, pg_temp.id('app_a'));
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_report'), null, '2021-01-01', true, pg_temp.id('app_b'));
reset role;
create function pg_temp.event_dates() returns text language sql stable as $$
  select string_agg(i.name || '=' || coalesce(a.event_date::text, 'unknown'), ' ' order by i.name)
  from grant_retention_assignments a join ids i on i.id = a.policy_id and i.name like 'P\_%' where a.workspace_id = pg_temp.id('Wx')
    and a.application_id = pg_temp.id('app_a') $$;
select is((select retain_until from vault_documents where id = pg_temp.id('d_x-evidence')), null::date,
  'the grant evidence''s keep-until is unknown while the award''s dates are, so it is kept');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_closeout_record(jsonb_build_object('application_id', pg_temp.id('app_a'), 'final_report_on', current_date - 1))$$,
  'GR004', null, 'staff cannot record a closeout');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_closeout_record(jsonb_build_object('application_id', pg_temp.id('app_b'), 'final_report_on', current_date - 1))$$,
  'GR517', null, 'a declined application has no award to close out');
select throws_ok($$select grant_closeout_record(jsonb_build_object('application_id', pg_temp.id('app_a')))$$, '22023', null,
  'a closeout gives the final report date or the closeout date');
select throws_ok($$select grant_closeout_record(jsonb_build_object('application_id', pg_temp.id('app_a'), 'closed_out_on', current_date + 2))$$,
  '22008', null, 'a closeout dated in the future');
select lives_ok($$insert into ids select 'c_a', grant_closeout_record(jsonb_build_object('application_id', pg_temp.id('app_a'),
                    'final_report_on', (current_date - interval '40 months')::date, 'note', 'Final financial report accepted by the funder.'))$$,
  'an admin records the final financial report date');
reset role;
select is(pg_temp.event_dates(),
  'P_close=unknown P_custom=2020-01-01 P_report=' || (current_date - interval '40 months')::date,
  'the application''s final-report assignment takes the date; the others keep theirs');
select is((select event_date from grant_retention_assignments where policy_id = pg_temp.id('P_report') and application_id = pg_temp.id('app_b')),
  '2021-01-01'::date, 'another application''s assignment is untouched');
select is((select retain_until from vault_documents where id = pg_temp.id('d_x-evidence')), null::date,
  'the keep-until stays unknown while the closeout date is');
-- fix M1: the owner corrects the final-report date on the Retention page; recording the closeout date later leaves it as corrected
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_report'), null, (current_date - interval '41 months')::date, true,
                                                pg_temp.id('app_a'))$$,
  'the owner corrects the final-report assignment''s date on the Retention page');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 'c_a2', grant_closeout_record(jsonb_build_object('application_id', pg_temp.id('app_a'),
                    'closed_out_on', (current_date - interval '39 months')::date, 'closeout_document_id', pg_temp.id('d_x-closeout')))$$,
  'the admin records the closeout date and the funder''s closeout letter');
reset role;
select is((select row(c.id = pg_temp.id('c_a'), c.client_id, c.workspace_id, c.final_report_on, c.closed_out_on, c.closeout_document_id, c.note,
                      c.test_data, c.recorded_by)::text
           from grant_closeouts c where c.id = pg_temp.id('c_a2')),
  (select row(true, f, pg_temp.id('Wx'), (current_date - interval '40 months')::date, (current_date - interval '39 months')::date,
              pg_temp.id('d_x-closeout'), 'Final financial report accepted by the funder.', false, '33333333-3333-3333-3333-333333333333'::uuid)::text
   from fx),
  'one closeout per application: the second record fills in the closeout date and keeps the final report date');
select is(pg_temp.event_dates(),
  'P_close=' || (current_date - interval '39 months')::date || ' P_custom=2020-01-01 P_report=' || (current_date - interval '41 months')::date,
  'the closeout assignment takes its date; the final-report assignment keeps the date corrected on the Retention page (fix M1)');
select is((select retain_until from vault_documents where id = pg_temp.id('d_x-evidence')),
  ((current_date - interval '41 months')::date + interval '36 months')::date,
  'the keep-until is recomputed by the existing rule: the longest one wins (36 months from the final report)');
select is(array[pg_temp.stage('app_a'), (select count(*) from audit_log where action = 'grant_retention.assign' and before is not null)::text,
                (select after ->> 'closed_out_on' from audit_log where action = 'grant_closeout.record' and object_id = pg_temp.id('c_a')::text
                 order by id desc limit 1)],
  array['awarded', '3', ((current_date - interval '39 months')::date)::text],
  'the stage stays awarded; each changed date went through grant_retention_assign (audited once each) and the closeout is audited');
select is((select after -> 'retention_assignment_ids' from audit_log where action = 'grant_closeout.record' and object_id = pg_temp.id('c_a')::text
           order by id desc limit 1),
  (select jsonb_agg(a.id) from grant_retention_assignments a where a.policy_id = pg_temp.id('P_close') and a.application_id = pg_temp.id('app_a')),
  'the closeout''s audit lists only the assignment it changed (fix M1)');
update vault_documents set legal_hold = true where id = pg_temp.id('d_x-evidence');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_dispose_confirm(pg_temp.id('d_x-evidence'), 'Retention ended')$$, 'GR003', null,
  'a legal hold still stops disposal once the keep-until has passed');
reset role;
update vault_documents set legal_hold = false where id = pg_temp.id('d_x-evidence');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_dispose_confirm(pg_temp.id('d_x-evidence'), 'Retention ended')$$, 'with the hold lifted, the owner may dispose of it');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_outcome_record(pg_temp.out('s_a', jsonb_build_object('decision', 'declined', 'notice_document_id', pg_temp.id('d_x-decline'),
                    'supersedes_id', pg_temp.id('o_a2'), 'correction_note', 'It was a decline after all.')))$$, '22023', null,
  'a closed-out award is not corrected into something else');

-- ---------------------------------------------------------------- Phase 2's withdrawal of an open application still works

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_application_withdraw(pg_temp.id('app_e'), 'The customer chose another program.')$$,
  'staff withdraw an application that was never submitted (Phase 2)');
reset role;
select is((select array[(select count(*) from grant_outcomes where application_id = pg_temp.id('app_e'))::text, pg_temp.stage('app_e')]),
  array['0', 'withdrawn'], 'with no outcome row: the outcome rule covers only leaving submitted');

-- ---------------------------------------------------------------- who reads (the five-role read test)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(array[(select count(*) from grant_outcomes), (select count(*) from grant_closeouts)], array[7, 1]::bigint[],
  'staff on the workspace read its outcomes and closeouts');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_outcomes), 0::bigint, 'unassigned staff of the agency read no outcome');
select is((select count(*) from grant_closeouts), 0::bigint, 'nor a closeout');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_outcomes), 0::bigint, 'staff of another workspace in the same client account read no outcome');
select is((select count(*) from grant_closeouts), 0::bigint, 'nor a closeout');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_outcomes), 0::bigint, 'a member of another agency reads no outcome');
select is((select count(*) from grant_closeouts), 0::bigint, 'nor a closeout');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_outcomes), 0::bigint, 'a signed-in person of no agency (a partner) reads no outcome');
select is((select count(*) from grant_closeouts), 0::bigint, 'nor a closeout');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_outcomes$$, '42501', null, 'anonymous callers read no outcome');
select throws_ok($$select count(*) from grant_closeouts$$, '42501', null, 'nor a closeout');
reset role;

select is(array[has_function_privilege('anon', 'public.grant_outcome_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_outcome_record(jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_closeout_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_closeout_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_outcomes_append_only()', 'execute')],
  array[false, true, false, true, false], 'members record outcomes and closeouts; the append-only guard is the trigger''s only');

select * from finish();
rollback;
