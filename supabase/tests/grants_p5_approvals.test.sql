begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(141);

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

-- Grant platform Phase 5 Task 7 (spec §5.5, §5.8, §5.9, §6, §9.8, D5-3; rulings PF-3, PF-4, T1-a, T5-b): the client's written approval of an
-- exact version, its revocation, the stage guard's ready_to_submit rule and the "client approval waiting" reminder. Every date counts from
-- now() (ruling T5-b). Fixtures (superuser; rolled back): agency 1: O owner, A admin, S1 staff (on Wx, the lead), S2 staff (on Wy), both
-- assigned to client F (funding), U staff of the agency not assigned to F; companies Xylo Farms (Wx; contacts cX, the primary one, and Dana)
-- and Yarrow Mills (Wy, contact cY), and Nobody, a contact of F at no company. Agency 2: O2 owner of client G. P: signed in with a live
-- session, member of no agency (the nearest a partner comes).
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
insert into contacts (client_id, first_name) select id, 'Nobody' from clients where name = 'F';

create temp table fx as
select (select id from clients where name = 'F') as f,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Yarrow Mills') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy,
       (select id from contacts where first_name = 'Dana') as dana, (select id from contacts where first_name = 'Nobody') as nobody;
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
-- a written approval of a version by Dana (an owner of Xylo Farms) on the signed form, now (when every fixture version was registered: the
-- transaction's time) in Chicago; p overrides any key
create function pg_temp.ap(p_version text, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('version_id', pg_temp.id(p_version), 'decision', 'approved', 'approver_contact_id', fx.dana,
           'approver_name', 'Dana Xylo', 'approver_title', 'Owner', 'authority_confirmed', true, 'method', 'signed_document',
           'evidence_document_id', pg_temp.id('d_x-form'), 'client_decided_at', now(), 'client_decided_tz', 'America/Chicago') || p
  from fx
$$;
grant execute on function pg_temp.ap(text, jsonb) to authenticated;
create function pg_temp.stage(p_app text) returns text language sql stable as $$ select stage from grant_applications where id = pg_temp.id(p_app) $$;
create function pg_temp.last_event(p_app text) returns text language sql stable as $$
  select row(from_stage, to_stage, actor, note)::text from grant_application_events where application_id = pg_temp.id(p_app) order by id desc limit 1 $$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select g, id from unnest(array['ga', 'gb', 'gc', 'ge', 'gw']) g, lateral grant_opportunity_upsert(pg_temp.rec(g));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'gd', id from grant_opportunity_upsert(pg_temp.rec('gd', '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'));
select set_config('app.grants_seed', '', true);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || a, grant_application_start(pg_temp.id('Wx'), pg_temp.id('g' || a)) from unnest(array['a', 'b', 'c', 'd', 'e', 'w']) a;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id(a), '44444444-4444-4444-4444-444444444444') from (values ('app_a'), ('app_d'), ('app_w')) v (a);
reset role;

-- The customers' files: one per version, the signed form and a saved email of Xylo Farms in Wx, and Yarrow Mills' signed form in Wy.
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, v.company, 'business_document', v.name, 'application/pdf', 10, v.status, 'staff', f || '/' || gen_random_uuid()
  from fx, lateral (values (x, 'x-a-1.pdf', 'stored'), (x, 'x-aa-1.pdf', 'stored'), (x, 'x-b-1.pdf', 'stored'), (x, 'x-bb-1.pdf', 'stored'),
                           (x, 'x-c-1.pdf', 'stored'), (x, 'x-d-1.pdf', 'stored'), (x, 'x-e-1.pdf', 'stored'), (x, 'x-w-1.pdf', 'stored'), (x, 'x-form-1.pdf', 'stored'),
                           (x, 'x-mail-1.pdf', 'stored'), (x, 'x-pending-1.pdf', 'pending'), (y, 'y-form-1.pdf', 'stored')) v (company, name, status);
insert into ids select 'd_' || regexp_replace(file_name, '-1.pdf$', ''), id from vault_documents;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select f, x, pg_temp.id('Wx'), d.id, 'other' from fx, vault_documents d where d.company_id = fx.x;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, y, pg_temp.id('Wy'), pg_temp.id('d_y-form'), 'other' from fx;

-- Each application on the outside track (Task 6's start, as the owner), with a version registered and approved inside the agency: the
-- approval moves it to client_review (ruling PF-2). app_b's first version is then replaced by one only registered.
update grant_applications set prep_track = 'outside', stage = 'drafting' where id in (select id from ids where name like 'app\_%');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v_' || a, grant_version_begin(pg_temp.id('app_' || a), pg_temp.id('d_x-' || a), 'outside_upload', null)
  from unnest(array['a', 'b', 'c', 'd', 'e', 'w']) a;
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v_' || a), repeat(n, 64), 100) from (values ('a', 'a'), ('b', 'b'), ('c', 'c'), ('d', 'd'), ('e', '3'), ('w', 'e')) v (a, n);
reset role;
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select grant_version_internal_approve(pg_temp.id('v_' || a), null) from unnest(array['a', 'b', 'c', 'd', 'e', 'w']) a;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v_b2', grant_version_begin(pg_temp.id('app_b'), pg_temp.id('d_x-bb'), 'outside_upload', null);
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v_b2'), repeat('f', 64), 100);
reset role;
select is((select array_agg(stage order by name) from grant_applications a join ids on ids.id = a.id and ids.name like 'app\_%'),
  array['client_review', 'client_review', 'client_review', 'client_review', 'client_review', 'client_review'], 'every application waits at client review');

-- ---------------------------------------------------------------- recording a decision: what is refused

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a'))$$, '42501', null, 'unassigned staff of the agency cannot record one');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a'))$$, '42501', null, 'nor staff of another workspace in the same client account');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"decision": "maybe"}'))$$, '22023', null, 'a decision outside the list');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"decision": "revoked"}'))$$, '22023', null,
  'a revocation has its own function');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"method": "fax"}'))$$, '22023', null, 'a method outside the list');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"method": "e_signature"}'))$$, '22023',
  'An e-signature is recorded from its signing request.', 'an e-signature needs its signing request (Task 8)');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"signing_request_id": 1}'))$$, '22023',
  'Only an e-signature has a signing request.', 'and only an e-signature has one');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', jsonb_build_object('approver_contact_id', (select cy from fx))))$$,
  'GR507', null, 'an approver at another company of the same client account: GR507');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', jsonb_build_object('approver_contact_id', (select nobody from fx))))$$,
  'GR507', null, 'an approver at no company: GR507');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"method": "phone", "evidence_document_id": null}'))$$, 'GR515', null,
  'a phone call never counts as approval: GR515');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"method": "in_person", "evidence_document_id": null}'))$$, 'GR515', null,
  'nor a meeting in person');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"evidence_document_id": null}'))$$, 'GR506', null,
  'a signed form needs the file: GR506');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"method": "email", "evidence_document_id": null}'))$$, 'GR506', null,
  'a saved email too');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', jsonb_build_object('evidence_document_id', pg_temp.id('d_y-form'))))$$,
  '23503', null, 'evidence of another workspace is refused (R1)');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', jsonb_build_object('evidence_document_id', pg_temp.id('d_x-pending'))))$$,
  '55000', null, 'and a file not stored yet is no evidence');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"authority_confirmed": false}'))$$, 'GR514', null,
  'the approver must confirm they can approve for the company: GR514');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"authority_confirmed": null}'))$$, 'GR514', null, 'unsaid is not confirmed');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', jsonb_build_object('client_decided_at', now() + interval '1 day')))$$,
  '22023', 'The client''s decision cannot be in the future. Check the date, time and zone.', 'a decision time in the future, said as such (fix M1)');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', jsonb_build_object('client_decided_at', now() - interval '1 hour')))$$,
  '22023', 'The client decided before this version was registered. Enter the date of their decision on this version.',
  'a decision dated before the version was registered is about another file (fix I1 c)');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', jsonb_build_object('evidence_document_id', pg_temp.id('d_x-a'))))$$,
  'GR506', null, 'the version''s own application file is not its approval (fix I1 a)');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"client_decided_tz": "Mars/Base"}'))$$, '22023', null,
  'a zone that does not exist (F2)');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"approver_name": "  "}'))$$, '22023', null, 'the approver''s name');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"note": "Too short"}'))$$, '22023', null, 'a note is 10 characters at least');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"note": "Her SSN 123-45-6789 is on the form."}'))$$, 'CR020', null,
  'a note never holds a sensitive number');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', '{"approver_title": "Owner, SSN 123-45-6789"}'))$$, 'CR020', null,
  'nor the approver''s title');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_b'))$$, 'GR504', null, 'a version a newer one replaced: GR504');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_b2'))$$, 'GR518', null,
  'a version not approved inside the agency: GR518 (ruling PF-3)');
reset role;
update grant_applications set eligibility_decision = 'ineligible' where id = pg_temp.id('app_c');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_c'))$$, 'GR513', null, 'the latest eligibility decision INELIGIBLE: GR513');
select grant_version_withdraw(pg_temp.id('v_c'), 'The customer stopped this application.');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_c'))$$, '22023', null, 'a withdrawn version takes no decision');
reset role;
select is((select count(*) from grant_client_approvals), 0::bigint, 'the refusals recorded nothing');

-- ---------------------------------------------------------------- changes requested by phone: noted, the stage stays, a task for the lead

set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 'cr_a', grant_client_approval_record(pg_temp.ap('v_a',
                    '{"decision": "changes_requested", "method": "phone", "evidence_document_id": null, "authority_confirmed": false,
                      "approver_title": null, "note": "Dana wants the budget page redone.", "test_data": true}'))$$,
  'an admin notes the client''s phone call asking for changes');
reset role;
select is((select row(decision, method, version_id, approver_contact_id, approver_name, approver_title, authority_confirmed, evidence_document_id,
                      fingerprint_approved, statement_version, client_decided_tz, note, test_data, recorded_by, application_id, workspace_id)::text
           from grant_client_approvals where id = pg_temp.id('cr_a')),
  (select row('changes_requested', 'phone', pg_temp.id('v_a'), dana, 'Dana Xylo', null::text, false, null::bigint, repeat('a', 64), 'p5-approval-1',
              'America/Chicago', 'Dana wants the budget page redone.', false, '33333333-3333-3333-3333-333333333333'::uuid, pg_temp.id('app_a'),
              pg_temp.id('Wx'))::text from fx),
  'the row: the approver as given, the version''s fingerprint, the statement''s version, live data (the caller''s test_data is ignored)');
select is(pg_temp.stage('app_a'), 'client_review', 'the stage stays at client review');
select is((select row(m.kind, m.label, t.title, t.assignee_user_id, t.contact_id, t.due_at > now() + interval '71 hours', t.description)::text
           from grant_milestones m join tasks t on t.client_id = m.client_id and t.id = m.task_id where m.application_id = pg_temp.id('app_a')),
  (select row('client_approval', 'The client asked for changes', 'Grant milestone: client approval received',
              '44444444-4444-4444-4444-444444444444'::uuid, cx, true, '/clients/' || f || '/grants/applications/' || pg_temp.id('app_a'))::text from fx),
  'a task for the lead on the primary contact, due in 3 days, its title naming no grant or company (ruling PF-1)');
select is((select text from notifications where engine_key = 'gops:client_changes:' || pg_temp.id('cr_a') || ':44444444-4444-4444-4444-444444444444'),
  'The client asked for changes to version 1 of the Xylo Farms application for Rural business grant ga. Your task is on the application.',
  'and the lead is told');
select is((select after from audit_log where action = 'grant_client_approval.record' and object_id = pg_temp.id('cr_a')::text),
  jsonb_build_object('version_id', pg_temp.id('v_a'), 'decision', 'changes_requested', 'method', 'phone', 'approver_contact_id', (select dana from fx),
                     'evidence_document_id', null, 'stage', 'client_review', 'milestone_id',
                     (select id from grant_milestones where application_id = pg_temp.id('app_a'))),
  'audited, ids only');

-- ---------------------------------------------------------------- the written approval: ready to submit

set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 'ap_a', grant_client_approval_record(pg_temp.ap('v_a'))$$,
  'an admin records Dana''s signed form, attached from the workspace');
reset role;
select is(pg_temp.stage('app_a'), 'ready_to_submit', 'the application is ready to submit');
select is(pg_temp.last_event('app_a'),
  row('client_review', 'ready_to_submit', '33333333-3333-3333-3333-333333333333'::uuid, 'Version 1 approved by the client in writing.')::text,
  'with its event');
select is(private.grant_version_approved(pg_temp.id('v_a')), pg_temp.id('ap_a'), 'the approval is in force for the version');
select is((select row(decision, method, evidence_document_id, approver_title, authority_confirmed, signing_request_id, client_decided_at = now())::text
           from grant_client_approvals where id = pg_temp.id('ap_a')),
  row('approved', 'signed_document', pg_temp.id('d_x-form'), 'Owner', true, null::bigint, true)::text, 'with its evidence and the approver''s word');
select is((select text from notifications where engine_key = 'gops:client_approved:' || pg_temp.id('ap_a') || ':44444444-4444-4444-4444-444444444444'),
  'The client approved version 1 of the Xylo Farms application for Rural business grant ga in writing. The client submits it in the funder''s '
  || 'portal. Record the submission when they have.', 'the lead is told the next step');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a', jsonb_build_object('evidence_document_id', pg_temp.id('d_x-mail'))))$$,
  '22023', null, 'a second decision while it is ready to submit: revoke first');
reset role;

-- ---------------------------------------------------------------- revocation: a new row, back to client review

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_client_approval_revoke(pg_temp.id('ap_a'), 'Dana withdrew the approval by email.')$$, '42501', null,
  'unassigned staff cannot revoke one');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_revoke(pg_temp.id('ap_a'), 'Too short')$$, '22023', null, 'a revocation says why in 10 characters');
select throws_ok($$select grant_client_approval_revoke(pg_temp.id('cr_a'), 'Dana withdrew the approval by email.')$$, '22023', null,
  'only an approval is revoked');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 'rv_a', grant_client_approval_revoke(pg_temp.id('ap_a'), 'Dana withdrew the approval by email.')$$,
  'an admin revokes the approval');
reset role;
select is((select row(decision, revokes_id, version_id, note, recorded_by, method, approver_name, test_data)::text
           from grant_client_approvals where id = pg_temp.id('rv_a')),
  row('revoked', pg_temp.id('ap_a'), pg_temp.id('v_a'), 'Dana withdrew the approval by email.', '33333333-3333-3333-3333-333333333333'::uuid,
      null::text, null::text, false)::text, 'a revoked row pointing at the approval it ends');
select is(pg_temp.stage('app_a'), 'client_review', 'the application is back at client review');
select is(pg_temp.last_event('app_a'),
  row('ready_to_submit', 'client_review', '33333333-3333-3333-3333-333333333333'::uuid, 'The client''s approval was revoked.')::text, 'with its event');
select is(private.grant_version_approved(pg_temp.id('v_a')), null, 'no approval is in force');
select is((select text from notifications where engine_key = 'gops:client_revoked:' || pg_temp.id('rv_a') || ':44444444-4444-4444-4444-444444444444'),
  'The client''s approval of version 1 of the Xylo Farms application for Rural business grant ga was revoked. Get a new written approval '
  || 'before it is submitted.', 'the lead is told');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_client_approval_revoke(pg_temp.id('ap_a'), 'Dana withdrew the approval by email.'), pg_temp.id('rv_a'),
  'revoking it again changes nothing');
reset role;
select is((select count(*) from audit_log where action = 'grant_client_approval.revoke' and object_id = pg_temp.id('rv_a')::text), 1::bigint,
  'the revocation is audited once');

-- a new written approval counts again; a new version then voids it (Review Focus 2)
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'ap_a2', grant_client_approval_record(pg_temp.ap('v_a'))$$,
  'the same version takes the same signed form again after the revocation (ruling T7-a b)');
reset role;
select is(pg_temp.stage('app_a'), 'ready_to_submit', 'ready to submit again');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v_a2', grant_version_begin(pg_temp.id('app_a'), pg_temp.id('d_x-aa'), 'outside_upload', null);
reset role;
select is(array[pg_temp.stage('app_a'), private.grant_version_approved(pg_temp.id('v_a'))::text], array['client_review', null],
  'a new version moves it back and the approval of the old one no longer counts');

-- ---------------------------------------------------------------- the stage guard (spec §5.8), whoever moves the stage

select throws_ok($$update grant_applications set stage = 'ready_to_submit' where id = pg_temp.id('app_d')$$, 'GR505', null,
  'the database owner cannot make an application ready to submit without an approval in force');
select throws_ok($$update grant_applications set stage = 'ready_to_submit' where id = pg_temp.id('app_a')$$, 'GR505', null,
  'nor with an approval of a version a newer one replaced');
select is(pg_temp.stage('app_d'), 'client_review', 'it stays at client review');

-- the new version, approved inside the agency, needs the client's approval of it (Review Focus 2; fix I1)
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v_a2'), repeat('1', 64), 100);
reset role;
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select grant_version_internal_approve(pg_temp.id('v_a2'), null);
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a2'))$$, 'GR506', null,
  'the signed form that approved version 1 does not approve version 2 (fix I1 b)');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a2', jsonb_build_object('evidence_document_id', pg_temp.id('d_x-aa'))))$$,
  'GR506', null, 'nor does version 2''s own file');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_a2', jsonb_build_object('evidence_document_id', pg_temp.id('d_x-a'))))$$,
  'GR506', null, 'nor version 1''s file');
select lives_ok($$insert into ids select 'ap_a3', grant_client_approval_record(pg_temp.ap('v_a2',
                    jsonb_build_object('method', 'email', 'evidence_document_id', pg_temp.id('d_x-mail'))))$$,
  'Dana''s email approving version 2, saved as a PDF, does');
reset role;
select is(array[pg_temp.stage('app_a'), private.grant_version_approved(pg_temp.id('v_a2'))::text],
  array['ready_to_submit', pg_temp.id('ap_a3')::text], 'version 2 is ready to submit on its own approval');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
insert into ids select 'rv_a2', grant_client_approval_revoke(pg_temp.id('ap_a2'), 'Version 1 was replaced; this approval is history.');
reset role;
select is(array[pg_temp.stage('app_a'), (select count(*) from notifications where engine_key like 'gops:client_revoked:' || pg_temp.id('rv_a2') || ':%')::text],
  array['ready_to_submit', '0'], 'revoking the replaced version''s approval keeps the stage and tells no one (fix M6)');

-- a test-data grant's decision is test data (C-8)
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
insert into ids select 'cr_d', grant_client_approval_record(pg_temp.ap('v_d',
  '{"decision": "changes_requested", "method": "phone", "evidence_document_id": null, "test_data": false}'));
reset role;
select is((select test_data from grant_client_approvals where id = pg_temp.id('cr_d')), true, 'a test-data grant''s decision is test data (C-8)');
select is((select text from notifications where engine_key = 'gops:client_changes:' || pg_temp.id('cr_d') || ':44444444-4444-4444-4444-444444444444'),
  'Test data: The client asked for changes to version 1 of the Xylo Farms application for TEST DATA: Rural business grant. Your task is on '
  || 'the application.', 'and its notice says it is test data (fix M2)');
select is((select count(*) from notifications where engine_key like 'gops:client_approved:' || pg_temp.id('ap_a2') || ':%'), 0::bigint,
  'the lead who recorded a decision is not told of it');

-- ---------------------------------------------------------------- an archived workspace, no primary contact, a lead who left (stage 2, T7 M5)

update grant_workspaces set status = 'archived' where id = pg_temp.id('Wx');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_d'))$$, 'GR014', null, 'an archived workspace takes no decision: GR014');
select throws_ok($$select grant_client_approval_revoke(pg_temp.id('ap_a3'), 'Dana withdrew the approval by email.')$$, 'GR014', null,
  'nor a revocation');
reset role;
update grant_workspaces set status = 'active', primary_contact_id = null where id = pg_temp.id('Wx');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v_d',
                     '{"decision": "changes_requested", "method": "phone", "evidence_document_id": null, "authority_confirmed": false}'))$$,
  'P0002', null, 'changes requested on a workspace with no primary contact: P0002 (the task has no contact to go on)');
reset role;
update grant_workspaces set primary_contact_id = (select cx from fx) where id = pg_temp.id('Wx');
-- S2 works on Wy only: a lead who no longer works on this customer's grants, as the readers see one (ruling T1-a)
update grant_applications set lead_user_id = '66666666-6666-6666-6666-666666666666' where id = pg_temp.id('app_d');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$insert into ids select 'cr_d2', grant_client_approval_record(pg_temp.ap('v_d',
                    '{"decision": "changes_requested", "method": "in_person", "evidence_document_id": null, "authority_confirmed": false,
                      "note": "Dana asked in person for a shorter summary."}'))$$,
  'an admin notes changes the client asked for in person');
reset role;
select is((select row(c.decision, c.method, t.assignee_user_id)::text
           from grant_client_approvals c, grant_milestones m join tasks t on t.client_id = m.client_id and t.id = m.task_id
           where c.id = pg_temp.id('cr_d2') and m.application_id = pg_temp.id('app_d') order by m.id desc limit 1),
  row('changes_requested', 'in_person', '33333333-3333-3333-3333-333333333333'::uuid)::text,
  'noted as changes requested in person; with the lead gone, the task goes to the person who recorded it');
select is((select count(*) from notifications where engine_key like 'gops:client_changes:' || pg_temp.id('cr_d2') || ':%'), 0::bigint,
  'and the lead who left is not told');
update grant_applications set lead_user_id = '44444444-4444-4444-4444-444444444444' where id = pg_temp.id('app_d');

-- ---------------------------------------------------------------- the CRM's e-signature (Task 8)

-- Signing requests as the signing system leaves them (superuser), sent: the approval statement to Dana after app_e's version was registered
-- (sr_ok, sr_unsigned, sr_e2, sr_generic, sr_late), one to cY of Yarrow Mills, one sent an hour before the version, one of another title,
-- and client G's own. pg_temp.sign then completes a signature as the sign route does.
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 10, 'stored', 'signing', c.id || '/' || gen_random_uuid() from clients c;
create function pg_temp.sr(p_name text, p_client text, p_contact bigint, p_title text, p_created timestamptz)
returns void language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = p_client);
  v_id bigint;
begin
  insert into signing_requests (client_id, contact_id, title, source, original_document_id, original_sha256, page_count, created_at)
  select v_client, p_contact, p_title, 'text', d.id, sha256(convert_to(p_name, 'UTF8')), 1, p_created
  from vault_documents d where d.client_id = v_client and d.class = 'contract'
  returning id into v_id;
  insert into signing_signers (client_id, request_id, contact_id, email) values (v_client, v_id, p_contact, 'signer@example.com');
  insert into ids values (p_name, v_id);
end $$;
create function pg_temp.sign(p_name text) returns void language sql as $$
  update signing_signers set status = 'signed', signed_name = 'Dana Q. Xylo', method = 'typed', signed_at = now() where request_id = pg_temp.id(p_name);
  update signing_requests r set status = 'signed', signed_at = now(), signed_document_id = r.original_document_id,
                                signed_sha256 = sha256(convert_to('signed ' || p_name, 'UTF8'))
  where r.id = pg_temp.id(p_name);
$$;
select pg_temp.sr(n, 'F', dana, 'Grant application approval', now()) from fx, unnest(array['sr_ok', 'sr_unsigned', 'sr_e2', 'sr_generic', 'sr_late']) n;
select pg_temp.sr('sr_cy', 'F', cy, 'Grant application approval', now()) from fx;
select pg_temp.sr('sr_early', 'F', dana, 'Grant application approval', now() - interval '1 hour') from fx;
select pg_temp.sr('sr_other', 'F', dana, 'Service agreement', now()) from fx;
insert into contacts (client_id, first_name) select id, 'Gus' from clients where name = 'G';
select pg_temp.sr('sr_g', 'G', (select id from contacts where first_name = 'Gus'), 'Grant application approval', now());
select pg_temp.sign('sr_late'); -- opened and signed before it was tied to a version
-- Dana's e-signature of app_e's version, recorded from the request; p overrides any key
create function pg_temp.es(p_request text, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('version_id', pg_temp.id('v_e'), 'decision', 'approved', 'approver_contact_id', fx.dana, 'authority_confirmed', true,
           'method', 'e_signature', 'signing_request_id', pg_temp.id(p_request), 'client_decided_tz', 'America/Chicago') || p
  from fx
$$;
grant execute on function pg_temp.es(text, jsonb) to authenticated;
create function pg_temp.link(p_version text, p_request text) returns bigint language sql as $$
  select grant_approval_request_link(pg_temp.id(p_version), pg_temp.id(p_request))
$$;
grant execute on function pg_temp.link(text, text) to authenticated;

-- tying a sent request to the version it was sent for (fix round 1, I1)
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select pg_temp.link('v_e', 'sr_ok')$$, '42501', null, 'unassigned staff cannot tie a request to a version');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'lk_ok', pg_temp.link('v_e', 'sr_ok')$$, 'the lead ties Dana''s request to app_e''s version');
select is(pg_temp.link('v_e', 'sr_ok'), pg_temp.id('lk_ok'), 'tying it again changes nothing');
select lives_ok($$select pg_temp.link('v_e', a) from unnest(array['sr_unsigned', 'sr_e2']) a$$, 'two more of Dana''s requests for app_e');
select throws_ok($$select pg_temp.link('v_d', 'sr_ok')$$, '22023', null, 'a request tied to one version is never tied to another');
select throws_ok($$select pg_temp.link('v_e', 'sr_g')$$, '23503', null, 'a request of another client account: 23503');
select throws_ok($$select pg_temp.link('v_e', 'sr_cy')$$, 'GR507', null, 'a request to a contact at another company: GR507');
select throws_ok($$select pg_temp.link('v_e', 'sr_early')$$, '22023', null, 'a request sent before the version was registered');
select throws_ok($$select pg_temp.link('v_e', 'sr_other')$$, '22023', null, 'a request of another title');
select throws_ok($$select pg_temp.link('v_e', 'sr_late')$$, '22023', null, 'a request already signed (no longer just sent)');
select throws_ok($$select pg_temp.link('v_b', 'sr_generic')$$, 'GR504', null, 'a version a newer one replaced: GR504');
select throws_ok($$select pg_temp.link('v_b2', 'sr_generic')$$, 'GR518', null, 'a version not approved inside the agency: GR518');
reset role;
select is((select row(client_id, workspace_id, application_id, version_id, signing_request_id, test_data, created_by)::text
           from grant_approval_requests where id = pg_temp.id('lk_ok')),
  (select row(f, pg_temp.id('Wx'), pg_temp.id('app_e'), pg_temp.id('v_e'), pg_temp.id('sr_ok'), false,
              '44444444-4444-4444-4444-444444444444'::uuid)::text from fx),
  'the link: the version, its application and workspace, the request, live data, who sent it');
select is((select after from audit_log where action = 'grant_client_approval.send' and object_id = pg_temp.id('lk_ok')::text),
  jsonb_build_object('version_id', pg_temp.id('v_e'), 'signing_request_id', pg_temp.id('sr_ok'), 'contact_id', (select dana from fx)),
  'audited once, ids only');

-- recording the signed request
select pg_temp.sign(n) from unnest(array['sr_ok', 'sr_e2', 'sr_generic', 'sr_cy', 'sr_early', 'sr_other', 'sr_g']) n;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_g'))$$, '23503', null, 'a signing request of another client account: 23503');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_cy'))$$, 'GR507', null,
  'a request addressed to another contact (cY, of Yarrow Mills): GR507');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_unsigned'))$$, 'GR506', null, 'a request not signed yet: GR506');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_e2', jsonb_build_object('version_id', pg_temp.id('v_d'))))$$, 'GR506', null,
  'a request signed for v_e does not approve v_d, before any use (fix round 1, I1)');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_generic'))$$, 'GR506', null,
  'nor does a send of the same title never tied to the version');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_early'))$$, 'GR506', null,
  'nor one sent before the version was registered');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_other'))$$, 'GR506', null, 'nor a signed document of another title');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_ok', jsonb_build_object('evidence_document_id', pg_temp.id('d_x-form'))))$$,
  '22023', 'An e-signature''s evidence is its signed copy. Attach no file.', 'an e-signature carries no evidence document (fix round 1, M4)');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_ok', '{"decision": "changes_requested"}'))$$, '22023',
  'An e-signature records an approval.', 'an e-signature records an approval only');
select lives_ok($$insert into ids select 'ap_e', grant_client_approval_record(pg_temp.es('sr_ok',
                    '{"approver_name": "Someone Else", "client_decided_at": "2020-01-01T00:00:00Z"}'))$$,
  'Dana''s signed request records the approval');
reset role;
select is((select row(decision, method, signing_request_id, evidence_document_id, approver_contact_id, approver_name, authority_confirmed,
                      client_decided_at = (select signed_at from signing_requests where id = pg_temp.id('sr_ok')), fingerprint_approved)::text
           from grant_client_approvals where id = pg_temp.id('ap_e')),
  (select row('approved', 'e_signature', pg_temp.id('sr_ok'), null::bigint, dana, 'Dana Q. Xylo', true, true, repeat('3', 64))::text from fx),
  'the request is the evidence: the name signed with and the time it was signed (the caller''s are ignored)');
select is(pg_temp.stage('app_e'), 'ready_to_submit', 'the application is ready to submit');
select is((select after -> 'signing_request_id' from audit_log where action = 'grant_client_approval.record' and object_id = pg_temp.id('ap_e')::text),
  to_jsonb(pg_temp.id('sr_ok')), 'audited with the request');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.es('sr_ok', jsonb_build_object('version_id', pg_temp.id('v_d'))))$$, 'GR506', null,
  'a request that approved one version does not approve another application''s');
reset role;

-- ---------------------------------------------------------------- append-only for every role

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$update grant_client_approvals set note = 'Changed afterwards, quietly.' where id = pg_temp.id('ap_a')$$, '42501', null,
  'a member cannot change an approval');
select throws_ok($$delete from grant_client_approvals where id = pg_temp.id('ap_a')$$, '42501', null, 'nor delete one');
select throws_ok($$insert into grant_client_approvals (client_id, workspace_id, application_id, version_id, decision, revokes_id, note, test_data)
                   select f, pg_temp.id('Wx'), pg_temp.id('app_a'), pg_temp.id('v_a'), 'revoked', pg_temp.id('ap_a2'), 'Written past the function.', false from fx$$,
  '42501', null, 'nor write one past the functions');
reset role;
set local role service_role;
select throws_ok($$update grant_client_approvals set note = 'Changed afterwards, quietly.' where id = pg_temp.id('ap_a')$$, '42501', null,
  'the service role cannot change one');
select throws_ok($$delete from grant_client_approvals where id = pg_temp.id('ap_a')$$, '42501', null, 'nor delete one');
reset role;
select throws_ok($$update grant_client_approvals set note = 'Changed afterwards, quietly.' where id = pg_temp.id('ap_a')$$, '42501', null,
  'nor the database owner the API runs as');
select throws_ok($$delete from grant_client_approvals where id = pg_temp.id('ap_a')$$, '42501', null, 'who cannot delete one either');
-- with cascade: since Task 9, grant_submissions refers to it, so a plain truncate stops at that foreign key (0A000) before the trigger
select throws_ok($$truncate grant_client_approvals cascade$$, '42501', null, 'nor truncate the table (fix M7)');
select is((select count(*) from grant_client_approvals where id = pg_temp.id('ap_a') and note is null), 1::bigint, 'the approval is as it was');

-- ---------------------------------------------------------------- the "client approval waiting" reminder (spec §6, ruling PF-4)

-- v_w was approved inside the agency 4 days ago and the client has not decided
update grant_application_versions set internal_approved_at = now() - interval '4 days' where id = pg_temp.id('v_w');
-- v_e too (T7 M5), but the client approved it by e-signature; it is put back at client review past the guard, so only its approval in
-- force keeps it out of the reminder
update grant_application_versions set internal_approved_at = now() - interval '4 days' where id = pg_temp.id('v_e');
set local session_replication_role = replica;
update grant_applications set stage = 'client_review' where id = pg_temp.id('app_e');
set local session_replication_role = origin;
select set_config('request.jwt.claims', '', true); -- the runs below carry no JWT, as cron's do
set local role service_role;
select is((grant_ops_daily(now()) ->> 'client_approval_waiting')::int, 1,
  'one version has waited more than 3 days for the client (v_e, as old, has an approval in force)');
reset role;
select is((select array_agg(user_id::text) from notifications where engine_key like 'gops:approval_waiting:' || pg_temp.id('v_w') || ':0:%'),
  array['44444444-4444-4444-4444-444444444444'], 'its lead is told once');
select is((select text from notifications where engine_key like 'gops:approval_waiting:' || pg_temp.id('v_w') || ':0:%'),
  'Version 1 of the Xylo Farms application for Rural business grant gw has waited more than 3 days for the client''s written approval.',
  'in plain words');
select is((select count(*) from notifications where engine_key like 'gops:approval_waiting:%' and engine_key not like 'gops:approval_waiting:' || pg_temp.id('v_w') || ':%'),
  0::bigint, 'no other version: approved hours ago, with changes requested, or replaced');
set local role service_role;
select is((grant_ops_daily(now() + interval '1 hour') ->> 'client_approval_waiting')::int, 0, 'the same day again: nothing');
select is((grant_ops_daily(now() + interval '5 days') ->> 'client_approval_waiting')::int, 0, 'nor within its first week');
select is((grant_ops_daily(now() + interval '6 days') ->> 'client_approval_waiting')::int, 1,
  'once more when it has waited 10 days, a week after the first notice''s 3');
reset role;
select is((select count(*) from notifications where engine_key like 'gops:approval_waiting:' || pg_temp.id('v_w') || ':1:%'), 1::bigint,
  'keyed by the version and the week');
update grant_applications set stage = 'drafting' where id = pg_temp.id('app_w'); -- Phase 4's move back to redraft (C-1 v1.1)
set local role service_role;
select is((grant_ops_daily(now() + interval '13 days') ->> 'client_approval_waiting')::int, 0,
  'an application moved back to drafting is not waiting for the client, its third week included (fix M3)');
reset role;
-- the client's approval of v_e is revoked: v_e waits for the client again (T7 M5)
set local session_replication_role = replica;
update grant_applications set stage = 'ready_to_submit' where id = pg_temp.id('app_e');
set local session_replication_role = origin;
update grant_applications set lead_user_id = '44444444-4444-4444-4444-444444444444' where id = pg_temp.id('app_e');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_client_approval_revoke(pg_temp.id('ap_e'), 'Dana withdrew the e-signed approval by email.');
select set_config('request.jwt.claims', '', true);
reset role;
set local role service_role;
select is((grant_ops_daily(now() + interval '13 days') ->> 'client_approval_waiting')::int, 1,
  'after its approval is revoked, the version waits for the client again');
reset role;
select is((select count(*) from notifications where engine_key like 'gops:approval_waiting:' || pg_temp.id('v_e') || ':%'), 1::bigint,
  'and its lead is told');

-- ---------------------------------------------------------------- who reads (the five-role read test)

insert into ids select 'n_wx', count(*) from grant_client_approvals where workspace_id = pg_temp.id('Wx');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select ok((select count(*) from grant_client_approvals) = pg_temp.id('n_wx') and pg_temp.id('n_wx') > 0, 'staff on the workspace read every decision of it');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_client_approvals), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_client_approvals where workspace_id <> pg_temp.id('Wy')), 0::bigint,
  'staff of another workspace in the same client account read none of this one''s');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_client_approvals), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_client_approvals), 0::bigint, 'a signed-in person of no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_client_approvals$$, '42501', null, 'anonymous callers read nothing');
reset role;

-- the approval requests tied to versions (fix round 1, I1): app_e's three, all in Wx
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from grant_approval_requests), 3::bigint, 'staff on the workspace read its approval requests');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_approval_requests), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_approval_requests), 0::bigint, 'staff of another workspace in the same client account read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_approval_requests), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_approval_requests), 0::bigint, 'a signed-in person of no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_approval_requests$$, '42501', null, 'anonymous callers read none');
reset role;

select is(array[has_function_privilege('anon', 'public.grant_client_approval_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_client_approval_record(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_client_approval_revoke(bigint, text)', 'execute'),
                has_function_privilege('anon', 'public.grant_client_approval_revoke(bigint, text)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_version_approved(bigint)', 'execute'),
                has_function_privilege('service_role', 'private.grant_version_approved(bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_approval_request_link(bigint, bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_approval_request_link(bigint, bigint)', 'execute')],
  array[false, true, true, false, false, false, false, true],
  'members record, revoke and tie a request to its version; the approval in force is SQL''s only');

-- ---------------------------------------------------------------- a purge takes the approvals with what they hang on

-- a client purged from the trash deletes its workspaces and applications; the cascade reaches the approvals once their parent is gone
select lives_ok($$delete from grant_applications where id = pg_temp.id('app_a')$$, 'an application can still be deleted with its approvals');
select is((select count(*) from grant_client_approvals where application_id = pg_temp.id('app_a')), 0::bigint, 'which go with it');
select set_config('app.grant_disposing', 'on', true); -- as the disposal does once the documents' keep periods end
select lives_ok($$delete from grant_workspaces where id = pg_temp.id('Wx')$$, 'a workspace can be deleted with its approvals (T7 M5)');
select set_config('app.grant_disposing', '', true);
select is((select count(*) from grant_client_approvals where workspace_id = pg_temp.id('Wx'))
          + (select count(*) from grant_approval_requests where workspace_id = pg_temp.id('Wx')), 0::bigint,
  'its decisions and approval requests go with it');

select * from finish();
rollback;
