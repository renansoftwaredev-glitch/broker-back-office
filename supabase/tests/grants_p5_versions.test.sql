begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(87);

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

-- Grant platform Phase 5 Task 4 (spec §5.4, §5.9, §9.6, §9.7; rulings PF-2, T2-b, T3-b): application versions, their fingerprints and the
-- internal approval. Fixtures (superuser; rolled back): agency 1: O owner, A admin, S1 staff (on Wx), S2 staff (on Wy), both assigned to
-- client F (funding), U staff of the agency not assigned to F; companies Xylo Farms (Wx, contact cX) and Yarrow Mills (Wy, contact cY).
-- Agency 2: O2 owner of client G. P: signed in with a live session, member of no agency (the nearest a partner comes).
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

create temp table fx as
select (select id from clients where name = 'F') as f,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Yarrow Mills') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy;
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
create function pg_temp.v(p_name text) returns grant_application_versions language sql stable as $$
  select * from grant_application_versions where id = pg_temp.id(p_name) $$;
create function pg_temp.hex(p_char text) returns text language sql immutable as $$ select repeat(p_char, 64) $$;
grant execute on function pg_temp.hex(text) to authenticated, service_role;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select 'g1', id from grant_opportunity_upsert(pg_temp.rec('g1'));
insert into ids select 'g2', id from grant_opportunity_upsert(pg_temp.rec('g2'));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'gfix', id from grant_opportunity_upsert(pg_temp.rec('gfix', '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'));
select set_config('app.grants_seed', '', true);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app', grant_application_start(pg_temp.id('Wx'), pg_temp.id('g1'));
insert into ids select 'app_rts', grant_application_start(pg_temp.id('Wx'), pg_temp.id('g2'));
insert into ids select 'app_out', grant_application_start(pg_temp.id('Wx'), pg_temp.id('gfix'));
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
insert into ids select 'app_y', grant_application_start(pg_temp.id('Wy'), pg_temp.id('g1'));
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id(a), '44444444-4444-4444-4444-444444444444') from (values ('app'), ('app_out')) v (a);
reset role;

-- The customers' files: seven of Xylo Farms in Wx (one still uploading) and one of Yarrow Mills in Wy (the vault and the link to the workspace
-- are written by their own functions in the product).
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, v.company, 'business_document', v.name, 'application/pdf', 10, v.status, 'staff', f || '/' || gen_random_uuid()
  from fx, lateral (values (x, 'x-one-1.pdf', 'stored'), (x, 'x-two-1.pdf', 'stored'), (x, 'x-three-1.pdf', 'stored'), (x, 'x-four-1.pdf', 'stored'),
                           (x, 'x-five-1.pdf', 'stored'), (x, 'x-six-1.pdf', 'stored'), (x, 'x-pending-1.pdf', 'pending'),
                           (y, 'y-file-1.pdf', 'stored')) v (company, name, status);
insert into ids select 'd_' || regexp_replace(file_name, '-1.pdf$', ''), id from vault_documents;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select f, x, pg_temp.id('Wx'), d.id, 'other' from fx, vault_documents d where d.company_id = fx.x;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, y, pg_temp.id('Wy'), pg_temp.id('d_y-file'), 'other' from fx;

-- ---------------------------------------------------------------- begin (assigned staff, owners, admins)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'v1', grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-one'), 'outside_upload', null)$$,
  'assigned staff register a version of the final file');
reset role;
select is((select row(status, version_no, fingerprint, byte_size, file_name, source, export_ref, test_data, client_id, workspace_id, created_by)::text
           from pg_temp.v('v1')),
  (select row('fingerprinting', 1, null::text, null::int, 'x-one-1.pdf', 'outside_upload', null::bigint, false, f, pg_temp.id('Wx'),
              '44444444-4444-4444-4444-444444444444'::uuid)::text from fx),
  'version 1 waits in fingerprinting, with the stored file''s name, live data and its writer');
select is(private.grant_version_current(pg_temp.id('app')), pg_temp.id('v1'), 'it is the current version');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'v2', grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-two'), 'outside_upload', null)$$,
  'a second version');
reset role;
select is((select row(status, version_no, export_ref)::text from pg_temp.v('v2')), row('fingerprinting', 2, null::bigint)::text, 'is version 2');
select is((pg_temp.v('v1')).status, 'superseded', 'and supersedes version 1');
select is(private.grant_version_current(pg_temp.id('app')), pg_temp.id('v2'), 'the newest version is the current one');
select is((select count(*) from audit_log where action = 'grant_version.begin' and object_type = 'grant_version'), 2::bigint, 'each begin is audited');
select is((select after from audit_log where action = 'grant_version.begin' and object_id = pg_temp.id('v2')::text),
  jsonb_build_object('application_id', pg_temp.id('app'), 'version_no', 2, 'source', 'outside_upload', 'grant_document_id', pg_temp.id('d_x-two'),
                     'superseded', array[pg_temp.id('v1')]), 'with what it superseded (ids only)');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-three'), 'platform_export', null)$$, '22023', null,
  'a platform export needs its export id');
select throws_ok($$select grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-three'), 'platform_export', 42)$$, 'GR004', null,
  'staff register none (S M-1), and a made-up one is refused to anyone (bridge B4: grants_ops_bridge_releases.test.sql)');
select throws_ok($$select grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-three'), 'outside_upload', 1)$$, '22023', null,
  'an upload has no export id');
select throws_ok($$select grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-three'), 'email', null)$$, '22023', null,
  'a source outside the list is refused');
select throws_ok($$select grant_version_begin(pg_temp.id('app'), pg_temp.id('d_y-file'), 'outside_upload', null)$$, '23503', null,
  'another workspace''s document is refused (R1)');
select throws_ok($$select grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-pending'), 'outside_upload', null)$$, '55000', null,
  'a file still uploading has no stored object to pin');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-three'), 'outside_upload', null)$$, '42501', null,
  'unassigned staff of the agency cannot register one');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-three'), 'outside_upload', null)$$, '42501', null,
  'nor staff of another workspace in the same client account');
reset role;
select is((select count(*) from grant_application_versions where application_id = pg_temp.id('app')), 2::bigint, 'the refusals made no version');
select throws_ok($$insert into grant_application_versions (client_id, workspace_id, application_id, version_no, source, grant_document_id, file_name, test_data)
                   select f, pg_temp.id('Wx'), pg_temp.id('app'), 9, 'outside_upload', pg_temp.id('d_y-file'), 'y-file-1.pdf', false from fx$$,
  '23503', null, 'the table itself takes only a document of the version''s workspace');

-- ---------------------------------------------------------------- the fingerprint (the service role only)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_version_fingerprint_set(pg_temp.id('v2'), pg_temp.hex('a'), 1234)$$, '42501', null,
  'a member cannot set a fingerprint');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_version_fingerprint_set(pg_temp.id('v2'), pg_temp.hex('a'), 1234)$$, '42501', null, 'not even an owner');
reset role;
set local role service_role;
select throws_ok($$select grant_version_fingerprint_set(pg_temp.id('v2'), 'not-a-hash', 1234)$$, '22023', null, 'a fingerprint is SHA-256 hex');
select throws_ok($$select grant_version_fingerprint_set(pg_temp.id('v2'), pg_temp.hex('a'), 0)$$, '22023', null, 'of a stored object with bytes');
select lives_ok($$select grant_version_fingerprint_set(pg_temp.id('v2'), pg_temp.hex('a'), 1234)$$, 'the service role sets it');
select lives_ok($$select grant_version_fingerprint_set(pg_temp.id('v1'), pg_temp.hex('b'), 99)$$,
  'a version superseded before it was hashed takes nothing, without an error');
reset role;
select is((select row(status, fingerprint, byte_size)::text from pg_temp.v('v2')), row('registered', pg_temp.hex('a'), 1234)::text,
  'version 2 is registered with its fingerprint and stored size');
select is((select row(status, fingerprint)::text from pg_temp.v('v1')), row('superseded', null::text)::text, 'version 1 stays as it was');
select is((select array_agg(user_id::text order by user_id) from notifications where engine_key like 'gops:version_ready:' || pg_temp.id('v2') || ':%'),
  array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333'], 'the owners and admins are told it waits for them');
select is((select text from notifications where engine_key = 'gops:version_ready:' || pg_temp.id('v2') || ':11111111-1111-1111-1111-111111111111'),
  'Version 2 of the Xylo Farms application for Rural business grant g1 is waiting for your approval.', 'in plain words');
select is((select count(*) from audit_log where action = 'grant_version.fingerprint' and object_id = pg_temp.id('v2')::text), 1::bigint,
  'the fingerprint is audited');

-- ---------------------------------------------------------------- internal approval (owners and admins)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v2'), null)$$, 'GR004', null, 'staff cannot approve inside the agency');
insert into ids select 'v3', grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-three'), 'outside_upload', null);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v3'), null)$$, 'GR503', null, 'a version still being checked: GR503');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v2'), null)$$, 'GR504', null, 'a superseded version: GR504');
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v3'), pg_temp.hex('c'), 2048);
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'i_budget', grant_package_item_add(pg_temp.id('app'), 'Project budget', 'budget', true);
insert into ids select 'i_letter', grant_package_item_add(pg_temp.id('app'), 'Letter of support', 'letter', false);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v3'), null)$$, 'GR516', null,
  'a required item not ready and no note: GR516');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v3'), '   ')$$, 'GR516', null, 'a blank note is no note');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v3'), 'Too short')$$, '22023', null, 'a note is 10 characters at least');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v3'), repeat('x', 1001))$$, '22023', null, 'and 1,000 at most');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v3'), 'The budget page carries SSN 123-45-6789 for now.')$$, 'CR020', null,
  'a note never holds a sensitive number');
select lives_ok($$select grant_version_internal_approve(pg_temp.id('v3'), 'The funder takes the budget after the deadline.')$$,
  'with a note saying why it can go ahead, it is approved');
reset role;
select is((select row(status, internal_approved_by, internal_approved_at is not null, internal_note)::text from pg_temp.v('v3')),
  row('internal_approved', '11111111-1111-1111-1111-111111111111'::uuid, true, 'The funder takes the budget after the deadline.')::text,
  'who approved it, when, and the note');
select is((select stage from grant_applications where id = pg_temp.id('app')), 'eligibility_review', 'a platform-track application stays where it is');
select is((select array_agg(user_id::text) from notifications where engine_key like 'gops:version_approved:' || pg_temp.id('v3') || ':%'),
  array['44444444-4444-4444-4444-444444444444'], 'the lead is told');
select is((select text from notifications where engine_key = 'gops:version_approved:' || pg_temp.id('v3') || ':44444444-4444-4444-4444-444444444444'),
  'Version 3 of the Xylo Farms application for Rural business grant g1 is approved inside the agency. Get the client''s written approval next.',
  'in plain words, live data with no test-data prefix');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_version_internal_approve(pg_temp.id('v3'), null)$$, 'approving it again changes nothing');
reset role;
select is((select count(*) from audit_log where action = 'grant_version.internal_approve' and object_id = pg_temp.id('v3')::text), 1::bigint,
  'the approval is audited once');

-- the checklist complete: accepted or waived (the SQL status, ruling T3-b) needs no note
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v4', grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-four'), 'outside_upload', null);
select grant_package_item_set(pg_temp.id('i_budget'), pg_temp.id('d_x-one'));
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v4'), pg_temp.hex('d'), 4096);
reset role;
select is((pg_temp.v('v3')).status, 'superseded', 'a new version supersedes the approved one: its approval no longer counts');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v4'), null)$$, 'GR516', null, 'a received document is not ready yet');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_package_item_accept(pg_temp.id('i_budget'));
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$select grant_version_internal_approve(pg_temp.id('v4'), null)$$,
  'every required item accepted (the optional one missing): an admin approves with no note');
reset role;
select is((select row(status, internal_note)::text from pg_temp.v('v4')), row('internal_approved', null::text)::text, 'approved, no note');

-- the dates in the checklist status (T4 M5; ruling T3-b): an accepted document that expires before the funder's deadline, or has expired,
-- is not ready
update grant_documents set valid_until = current_date + 30 where workspace_id = pg_temp.id('Wx') and vault_document_id = pg_temp.id('d_x-one');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v5', grant_version_begin(pg_temp.id('app'), pg_temp.id('d_x-three'), 'outside_upload', null);
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v5'), pg_temp.hex('7'), 4096);
reset role;
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v5'), null)$$, 'GR516', null,
  'an accepted document that expires before the funder''s deadline is not ready: GR516');
reset role;
update grant_documents set valid_until = current_date - 2 where workspace_id = pg_temp.id('Wx') and vault_document_id = pg_temp.id('d_x-one');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v5'), null)$$, 'GR516', null, 'nor is one that has expired');
select lives_ok($$select grant_version_internal_approve(pg_temp.id('v5'), 'The client sends the renewed budget next week.')$$,
  'with a note saying why it can go ahead, it is approved');
reset role;

-- GR513: the latest eligibility decision is INELIGIBLE (spec §5.9)
set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
insert into ids select 'vy', grant_version_begin(pg_temp.id('app_y'), pg_temp.id('d_y-file'), 'outside_upload', null);
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('vy'), pg_temp.hex('e'), 512);
reset role;
update grant_applications set eligibility_decision = 'ineligible' where id = pg_temp.id('app_y');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('vy'), 'The customer qualifies under the new rules.')$$, 'GR513', null,
  'the latest decision INELIGIBLE: GR513, note or not');
reset role;

-- ---------------------------------------------------------------- the outside track at drafting (ruling PF-2)

update grant_applications set prep_track = 'outside', stage = 'drafting' where id = pg_temp.id('app_out'); -- Task 6's start, as the owner
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'vo', grant_version_begin(pg_temp.id('app_out'), pg_temp.id('d_x-five'), 'outside_upload', null);
reset role;
select is((pg_temp.v('vo')).test_data, true, 'a version of a test-data grant is test data (C-8)');
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('vo'), pg_temp.hex('f'), 777);
reset role;
select is((select text from notifications where engine_key = 'gops:version_ready:' || pg_temp.id('vo') || ':11111111-1111-1111-1111-111111111111'),
  'Test data: Version 1 of the Xylo Farms application for TEST DATA: Rural business grant is waiting for your approval.',
  'a test-data version waiting for approval says so (C-8)');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$select grant_version_internal_approve(pg_temp.id('vo'), null)$$, 'an admin approves the outside-track version (no checklist items)');
reset role;
select is((select stage from grant_applications where id = pg_temp.id('app_out')), 'client_review', 'the outside track moves to client review');
select is((select row(from_stage, to_stage, actor, note)::text from grant_application_events
           where application_id = pg_temp.id('app_out') order by id desc limit 1),
  row('drafting', 'client_review', '33333333-3333-3333-3333-333333333333'::uuid, 'Version 1 approved inside the agency.')::text, 'with its event');
select is((select text from notifications where engine_key = 'gops:version_approved:' || pg_temp.id('vo') || ':44444444-4444-4444-4444-444444444444'),
  'Test data: Version 1 of the Xylo Farms application for TEST DATA: Rural business grant is approved inside the agency. Get the client''s written approval next.',
  'and the lead is told the next step, as test data');

-- ---------------------------------------------------------------- a new version on a ready_to_submit application (spec §5.4)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'vr1', grant_version_begin(pg_temp.id('app_rts'), pg_temp.id('d_x-five'), 'outside_upload', null);
reset role;
-- the client's approval is Task 7's; the stage is set past every trigger, as a fixture
set local session_replication_role = replica;
update grant_applications set stage = 'ready_to_submit' where id = pg_temp.id('app_rts');
set local session_replication_role = origin;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'vr2', grant_version_begin(pg_temp.id('app_rts'), pg_temp.id('d_x-six'), 'outside_upload', null)$$,
  'a new version while it is ready to submit');
reset role;
select is((select stage from grant_applications where id = pg_temp.id('app_rts')), 'client_review', 'moves it back to client review');
select is((select row(from_stage, to_stage, actor, note)::text from grant_application_events
           where application_id = pg_temp.id('app_rts') order by id desc limit 1),
  row('ready_to_submit', 'client_review', '44444444-4444-4444-4444-444444444444'::uuid, 'A new version replaced the approved one.')::text,
  'with an event row');
select is((pg_temp.v('vr1')).status, 'superseded', 'and the approved version no longer counts');

-- ---------------------------------------------------------------- withdraw (assigned staff, owners, admins)

set local session_replication_role = replica;
update grant_applications set stage = 'ready_to_submit' where id = pg_temp.id('app_rts');
set local session_replication_role = origin;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_version_withdraw(pg_temp.id('vr2'), 'The client found an error on page 3.')$$, '42501', null,
  'unassigned staff cannot withdraw a version');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_version_withdraw(pg_temp.id('vr2'), 'Too short')$$, '22023', null, 'a withdrawal says why in 10 characters or more');
select throws_ok($$select grant_version_withdraw(pg_temp.id('vr1'), 'The client found an error on page 3.')$$, 'GR504', null,
  'a superseded version is not withdrawn: GR504');
select lives_ok($$select grant_version_withdraw(pg_temp.id('vr2'), 'The client found an error on page 3.')$$, 'assigned staff withdraw the current one');
reset role;
select is((select row(status, withdrawn_by, withdrawn_at is not null, withdrawn_note)::text from pg_temp.v('vr2')),
  row('withdrawn', '44444444-4444-4444-4444-444444444444'::uuid, true, 'The client found an error on page 3.')::text, 'who withdrew it, when and why');
select is(private.grant_version_current(pg_temp.id('app_rts')), null, 'the application has no current version now');
select is((select row(from_stage, to_stage, note)::text from grant_application_events where application_id = pg_temp.id('app_rts') order by id desc limit 1),
  row('ready_to_submit', 'client_review', 'The approved version was withdrawn.')::text, 'and is back at client review, with its event');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_version_withdraw(pg_temp.id('vr2'), 'The client found an error on page 3.')$$, 'withdrawing it again changes nothing');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('vr2'), null)$$, '22023', null, 'a withdrawn version cannot be approved');
reset role;
select is((select count(*) from audit_log where action = 'grant_version.withdraw' and object_id = pg_temp.id('vr2')::text), 1::bigint,
  'the withdrawal is audited once');

-- ---------------------------------------------------------------- a submitted version is history (fix round 1, M2)

-- the submission is Task 9's; the stage is set past every trigger, as a fixture
set local session_replication_role = replica;
update grant_applications set stage = 'submitted' where id = pg_temp.id('app_out');
set local session_replication_role = origin;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_version_begin(pg_temp.id('app_out'), pg_temp.id('d_x-six'), 'outside_upload', null)$$, '22023', null,
  'a submitted application takes no new version');
select throws_ok($$select grant_version_withdraw(pg_temp.id('vo'), 'The client wants to change page 2.')$$, '22023', null,
  'nor withdraws the version it was submitted with');
reset role;
select is((pg_temp.v('vo')).status, 'internal_approved', 'which stays as it was');

-- ---------------------------------------------------------------- an ended application and an archived workspace

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_application_withdraw(pg_temp.id('app_rts'), 'The customer chose another funder.');
select throws_ok($$select grant_version_begin(pg_temp.id('app_rts'), pg_temp.id('d_x-six'), 'outside_upload', null)$$, '22023', null,
  'an application that ended takes no new version');
reset role;
update grant_workspaces set status = 'archived' where id = pg_temp.id('Wy');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_version_begin(pg_temp.id('app_y'), pg_temp.id('d_y-file'), 'outside_upload', null)$$, 'GR014', null,
  'an archived workspace takes no version');
select throws_ok($$select grant_version_withdraw(pg_temp.id('vy'), 'The customer stopped the work.')$$, 'GR014', null, 'nor withdraws one');
reset role;

-- ---------------------------------------------------------------- who reads (the five-role read test)

insert into ids select 'n_wx', count(*) from grant_application_versions where workspace_id = pg_temp.id('Wx');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select ok((select count(*) from grant_application_versions) = pg_temp.id('n_wx') and pg_temp.id('n_wx') > 0, 'staff on the workspace read every version of it');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_application_versions), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_application_versions where workspace_id <> pg_temp.id('Wy')), 0::bigint,
  'staff of another workspace in the same client account read none of this one''s');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_application_versions), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_application_versions), 0::bigint, 'a signed-in person of no agency (a partner) reads none');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$update grant_application_versions set status = 'internal_approved' where id = pg_temp.id('v4')$$, '42501', null,
  'members write only through the functions');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_application_versions$$, '42501', null, 'anonymous callers read nothing');
reset role;

select is(array[has_function_privilege('anon', 'public.grant_version_begin(bigint, bigint, text, bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_version_begin(bigint, bigint, text, bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_version_internal_approve(bigint, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_version_withdraw(bigint, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_version_fingerprint_set(bigint, text, int)', 'execute'),
                has_function_privilege('service_role', 'public.grant_version_fingerprint_set(bigint, text, int)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_version_current(bigint)', 'execute'),
                has_function_privilege('service_role', 'private.grant_version_current(bigint)', 'execute')],
  array[false, true, true, true, false, true, false, false],
  'members register, approve and withdraw; only the service role sets a fingerprint; the current version is SQL''s only');

select * from finish();
rollback;
