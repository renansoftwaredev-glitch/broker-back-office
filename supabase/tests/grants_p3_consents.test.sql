begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_sources.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(60);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 39 (spec §4.8, §15.9; rulings T39-a to T39-f): reviewer comments are kept and never read (the four paths that queue a reading
-- skip them; the worker's way to the file refuses them, GR041), and a customer's document consents. Fixtures (superuser; rolled back):
-- agency A has AO (owner), AS (staff, assigned to the funding client F and on its workspace Wx), A2 (staff, assigned to F, on Wy only) and
-- AU (staff, assigned to nothing); agency B has BO (owner); NP is signed in and in no agency (the nearest a partner comes). F has companies
-- X (Wx) and Y (Wy) with contacts cX and cY, two stored loan documents of cX (D1, D2, not linked), and one application in each workspace
-- (Ax, Ay) on the grant c-1.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666'), ('88888888-8888-8888-8888-888888888888'), ('22222222-2222-2222-2222-222222222222'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-a', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-a', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-a', '88888888-8888-8888-8888-888888888888', 'staff'),
               ('agency-b', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies where name = 'agency-a';
insert into client_plans (client_id, internal) select id, true from clients where name = 'F';
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u)
  where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('X'), ('Y')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || name from companies where name in ('X', 'Y');
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k.client_id, k.id, 'business_document', v.n, 'application/pdf', 10, 'stored', 'staff', k.client_id || '/' || gen_random_uuid()
  from contacts k, (values ('business-document-1.pdf'), ('business-document-2.pdf')) v (n) where k.first_name = 'cX';
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  select client_id, id, '\x01aa', 'v1' from vault_documents where file_name like 'business-document-%';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from companies where name = 'X') as x, (select id from companies where name = 'Y') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy,
       (select id from vault_documents where file_name = 'business-document-1.pdf') as d1,
       (select id from vault_documents where file_name = 'business-document-2.pdf') as d2;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2', 'amr',
    jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
-- an upload begun by the caller into a workspace, by name: its vault row id as <name>, its link id as g<name>
create function pg_temp.upload(p_name text, p_kind text, p_workspace text default 'Wx') returns void language sql as $$
  insert into ids select v.n, v.i from grant_document_begin(pg_temp.id(p_workspace), p_kind, 'application/pdf', 2048, '\x01dd', 'v1') b,
    lateral (values (p_name, b.id), ('g' || p_name, b.grant_document_id)) v (n, i);
$$;
grant execute on function pg_temp.upload(text, text, text) to authenticated;
-- security definer: the queue is the service role's only
create function pg_temp.jobs(p_link bigint) returns text language sql security definer as $$
  select string_agg(status, ',' order by id) from public.grant_jobs where dedupe_key = 'extract_document:' || p_link
$$;
grant execute on function pg_temp.jobs(bigint) to authenticated;
-- a consent as the Documents tab sends it: a past application's, for future applications, the signed form gS1, and the rest as given
create function pg_temp.c(p_doc text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('document_id', pg_temp.id(p_doc), 'purpose', 'past_application_reuse', 'scope', 'future_applications',
    'application_id', null, 'signer_name', 'Dana Lee', 'signer_role', 'Owner', 'signed_on', '2026-11-01', 'applicant_not_reviewer', true,
    'evidence_document_id', pg_temp.id('gS1')) || p_extra $$;
grant execute on function pg_temp.c(text, jsonb) to authenticated;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
reset role;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'c-1', 'live', 'https://api.grants.gov', 'A grant', 'https://grants.gov/search-results-detail/c-1', 'posted', 'h-c-1');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'eligibility_review', 'needs_verification'
  from grant_workspaces w, grant_opportunities o where w.id in (pg_temp.id('Wx'), pg_temp.id('Wy')) and o.source_id = 'c-1';
insert into ids select case when workspace_id = pg_temp.id('Wx') then 'Ax' else 'Ay' end, id from grant_applications;

-- ---------------------------------------------------------------- reviewer comments are kept and never read (T39-f)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select pg_temp.upload('R1', 'reviewer_feedback')$$, 'staff on the workspace begin an upload of reviewer comments');
select lives_ok($$select vault_document_complete(pg_temp.id('R1'))$$, 'and its file arrives');
select is(pg_temp.jobs(pg_temp.id('gR1')), null, 'the arrival of reviewer comments queues no reading');
select pg_temp.upload('B1', 'business_plan');
select vault_document_complete(pg_temp.id('B1'));
select is(pg_temp.jobs(pg_temp.id('gB1')), 'queued', 'a business plan''s arrival still queues its reading');

select pg_temp.as_user('11111111-1111-1111-1111-111111111111'); -- the owner reaches the vault's loan documents
insert into ids select 'gL1', grant_document_link(pg_temp.id('Wx'), d1, 'reviewer_feedback') from fx;
select is(pg_temp.jobs(pg_temp.id('gL1')), null, 'linking a vault document as reviewer comments queues no reading');
insert into ids select 'gL2', grant_document_link(pg_temp.id('Wx'), d2, 'business_plan') from fx;
select is(pg_temp.jobs(pg_temp.id('gL2')), 'queued', 'linking one as a business plan still queues its reading');

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_read_unscanned(pg_temp.id('gR1'))$$, 'Read it anyway on reviewer comments records the choice');
select is(pg_temp.jobs(pg_temp.id('gR1')), null, 'and queues no reading');
reset role;
update grant_documents set text_status = 'failed' where id = pg_temp.id('gR1'); -- as if a reading had ended failed
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_retry(pg_temp.id('gR1'))$$, 'Try again on reviewer comments');
select is(pg_temp.jobs(pg_temp.id('gR1')), null, 'queues no reading either');

reset role;
set local role service_role;
select throws_ok($$select * from grant_extraction_open((select f from fx), pg_temp.id('gR1'))$$, 'GR041', null,
  'the worker''s only way to the file refuses reviewer comments');
reset role;
select is((select count(*) from vault_access_log where item_kind = 'document' and item_id = pg_temp.id('R1') and action = 'machine_read'), 0::bigint,
  'nothing is logged as a machine read of the reviewer comments');
set local role service_role;
select is((select count(*) from grant_extraction_open((select f from fx), pg_temp.id('gB1'))), 1::bigint, 'a business plan still opens for the worker');
reset role;

-- ---------------------------------------------------------------- grant_consent_record (T39-a, T39-b, T39-d)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.upload('P1', 'past_application');
select vault_document_complete(pg_temp.id('P1'));
select pg_temp.upload('S1', 'other'); -- the client's signed permission form
select vault_document_complete(pg_temp.id('S1'));
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select pg_temp.upload('Y1', 'other', 'Wy');
select vault_document_complete(pg_temp.id('Y1'));

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', '{"applicant_not_reviewer": false}'))$$, 'GR052', null,
  'a permission that does not confirm the client was the applicant is refused');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', jsonb_build_object('evidence_document_id', pg_temp.id('gY1'))))$$, 'GR052', null,
  'a signed form from another workspace of the same client is refused');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', jsonb_build_object('evidence_document_id', pg_temp.id('gP1'))))$$, 'GR052', null,
  'a document is not its own signed form');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', '{"purpose": "reviewer_feedback_use"}'))$$, 'GR052', null,
  'the purpose follows the document''s kind');
select throws_ok($$select grant_consent_record(pg_temp.c('gB1'))$$, 'GR052', null, 'a business plan takes no permission');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', '{"signer_name": "  "}'))$$, 'GR052', null, 'nor one with no signer');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', '{"signed_on": null}'))$$, 'GR052', null, 'nor one with no date');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', jsonb_build_object('signed_on', current_date + 7)))$$, 'GR052', null,
  'nor one signed in the future');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', '{"scope": "this_application"}'))$$, 'GR052', null,
  '"this application" names an application');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', jsonb_build_object('scope', 'this_application', 'application_id', pg_temp.id('Ay'))))$$,
  'GR052', null, 'of this workspace');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', jsonb_build_object('application_id', pg_temp.id('Ax'))))$$, 'GR052', null,
  'and only "this application" does');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', '{"signer_name": "Dana, SSN 123-45-6789"}'))$$, 'CR020', null,
  'an ID number in the signer''s name is refused');
select lives_ok($$insert into ids select 'cP1', grant_consent_record(pg_temp.c('gP1'))$$, 'the assigned staff member records the permission');
reset role;
select is((select concat_ws(' ', client_id = (select f from fx), workspace_id = pg_temp.id('Wx'), purpose, scope, application_id is null, signer_name,
                            signer_role, signed_on, applicant_not_reviewer, evidence_document_id = pg_temp.id('gS1'), recorded_by, revoked_at is null)
           from grant_document_consents where id = pg_temp.id('cP1')),
  't t past_application_reuse future_applications t Dana Lee Owner 2026-11-01 t t 44444444-4444-4444-4444-444444444444 t',
  'the row: the workspace''s client, the purpose, the scope, the signer and the day, and who recorded it');
select is((select concat_ws(' ', object_type, after ->> 'document_id' = pg_temp.id('gP1')::text, after ->> 'purpose', after ->> 'scope')
           from audit_log where action = 'grant_consent.record' and object_id = pg_temp.id('cP1')::text),
  'grant_document_consent t past_application_reuse future_applications', 'audited as grant_consent.record');

-- ---------------------------------------------------------------- private.grant_consent_in_force (T39-c)

select is(private.grant_consent_in_force(pg_temp.id('gP1'), 'past_application_reuse'), true, 'a permission for future applications is in force');
select is(private.grant_consent_in_force(pg_temp.id('gP1'), 'past_application_reuse', pg_temp.id('Ax')), true, 'for an application too');
select is(private.grant_consent_in_force(pg_temp.id('gP1'), 'reviewer_feedback_use'), false, 'for its own purpose only');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1', '{"signer_name": "Sam Lee"}'))$$, 'GR052', null,
  'fix round 1 (T39-j): a second live permission for the same document and purpose is refused');
select lives_ok($$insert into ids select 'cR1', grant_consent_record(pg_temp.c('gR1',
                    jsonb_build_object('purpose', 'reviewer_feedback_use', 'scope', 'this_application', 'application_id', pg_temp.id('Ax'))))$$,
  'reviewer comments take a permission for this application only');
reset role;
select is(private.grant_consent_in_force(pg_temp.id('gR1'), 'reviewer_feedback_use', pg_temp.id('Ax')), true, 'in force for that application');
select is(private.grant_consent_in_force(pg_temp.id('gR1'), 'reviewer_feedback_use'), false, 'not with no application (only future applications count)');
select is(private.grant_consent_in_force(pg_temp.id('gR1'), 'reviewer_feedback_use', pg_temp.id('Ay')), false, 'nor for another application');
-- Task 42c (Gate 3C M-6): members may call it, through Task 51's invoker packet; it answers only for workspaces they reach
-- (grants_p3_gate_fix_three.test.sql)
select is(has_function_privilege('authenticated', 'private.grant_consent_in_force(bigint, text, bigint)', 'execute'), true,
  'members may call the check (Task 51''s invoker packet does)');

-- ---------------------------------------------------------------- grant_consent_revoke

set local role authenticated;
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select throws_ok($$select grant_consent_revoke(pg_temp.id('cP1'))$$, '42501', null, 'unassigned staff cannot revoke a permission');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1'))$$, '42501', null, 'nor record one');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_consent_record(pg_temp.c('gP1'))$$, '42501', null, 'nor can another agency');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_consent_revoke(pg_temp.id('cP1'))$$, 'the assigned staff member revokes it');
select throws_ok($$select grant_consent_revoke(pg_temp.id('cP1'))$$, '22023', null, 'once');
reset role;
select is(private.grant_consent_in_force(pg_temp.id('gP1'), 'past_application_reuse'), false, 'a revoked permission is not in force');
select is((select count(*) from audit_log where action = 'grant_consent.revoke' and object_id = pg_temp.id('cP1')::text), 1::bigint,
  'audited once as grant_consent.revoke');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'cP2', grant_consent_record(pg_temp.c('gP1'))$$, 'after the revoke, a new permission for it saves');
reset role;

-- ---------------------------------------------------------------- the table holds the rules for any writer

select throws_ok($$insert into grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on,
                                                        applicant_not_reviewer, evidence_document_id)
                   select f, pg_temp.id('Wx'), pg_temp.id('gP1'), 'past_application_reuse', 'future_applications', 'Dana Lee', 'Owner', '2026-11-01', false,
                          pg_temp.id('gS1') from fx$$,
  '23514', null, 'the table refuses a permission that does not confirm the client was the applicant');
select throws_ok($$insert into grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on,
                                                        applicant_not_reviewer, evidence_document_id)
                   select f, pg_temp.id('Wx'), pg_temp.id('gB1'), 'past_application_reuse', 'future_applications', 'Dana Lee', 'Owner', '2026-11-01', true,
                          pg_temp.id('gY1') from fx$$,
  '23503', null, 'and a signed form of another workspace'); -- gB1: no live permission, so the key, not the one-live index, refuses it
select throws_ok($$insert into grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on,
                                                        applicant_not_reviewer, evidence_document_id)
                   select f, pg_temp.id('Wx'), pg_temp.id('gP1'), 'past_application_reuse', 'this_application', 'Dana Lee', 'Owner', '2026-11-01', true,
                          pg_temp.id('gS1') from fx$$,
  '23514', null, 'and "this application" with no application');

-- ---------------------------------------------------------------- who reads (the five-role read test, T39-e)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$insert into ids select 'cL1', grant_consent_record(pg_temp.c('gL1', '{"purpose": "reviewer_feedback_use"}'))$$,
  'the owner records a permission for the linked reviewer comments');
reset role;
select throws_ok($$insert into grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on,
                                                        applicant_not_reviewer, evidence_document_id)
                   select f, pg_temp.id('Wx'), pg_temp.id('gL1'), 'reviewer_feedback_use', 'future_applications', 'Dana Lee', 'Owner', '2026-11-01', true,
                          pg_temp.id('gS1') from fx$$,
  '23505', null, 'the table itself holds one live permission per document and purpose, whoever writes');
create temp table seen_x as select count(*)::int as n from grant_document_consents where workspace_id = pg_temp.id('Wx');
grant select on seen_x to authenticated;
select is((select n from seen_x), 4, 'Wx holds four permissions, one of them revoked');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from grant_document_consents), (select n from seen_x), 'the assigned staff member reads the workspace''s permissions');
select throws_ok($$insert into grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on,
                                                        applicant_not_reviewer, evidence_document_id)
                   select f, pg_temp.id('Wx'), pg_temp.id('gP1'), 'past_application_reuse', 'future_applications', 'Dana Lee', 'Owner', '2026-11-01', true,
                          pg_temp.id('gS1') from fx$$,
  '42501', null, 'and writes them only through the two functions');
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select is((select count(*)::int from grant_document_consents), 0, 'unassigned staff of the agency read none');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*)::int from grant_document_consents), 0, 'staff on another workspace of the same client account read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from grant_document_consents), 0, 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*)::int from grant_document_consents), 0, 'a signed-in person in no agency (as a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_document_consents$$, '42501', null, 'anonymous cannot read permissions');
reset role;

-- ---------------------------------------------------------------- a disposed document's permission is never in force (T39-c)

-- no member session, as a definer the worker runs (Task 42c, M-6: a member's call is held to the workspaces they reach)
select set_config('request.jwt.claims', '', true);

select is(private.grant_consent_in_force(pg_temp.id('gL1'), 'reviewer_feedback_use'), true, 'the linked reviewer comments'' permission is in force');
do $$ begin
  perform set_config('app.grant_disposing', 'on', true); -- as grant_dispose_confirm does, for this transaction only
  update public.vault_documents set status = 'disposed', disposed_at = now() where id = (select d1 from fx);
end $$;
select is(private.grant_consent_in_force(pg_temp.id('gL1'), 'reviewer_feedback_use'), false, 'until the document is disposed of');

select * from finish();
rollback;
