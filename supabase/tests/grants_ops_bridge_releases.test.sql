begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(63);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
  delete from public.grant_jobs;
end $$;

-- Phase 5 bridge B4 (docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md, decisions B4-a to B4-f): the released client package
-- becomes the version the client approves. Fixtures (superuser; rolled back): agency 1: O owner, A admin, S1 staff (on Wx), S2 staff (on Wy), both
-- assigned to client F (funding); companies Xylo Farms (Wx) and Yarrow Mills (Wy). Agency 2: O2 owner of client G. Live grants g1 to g5. In Wx:
-- app1 (g1, client review; its proposal's packages pk_old, released two hours ago, pk, released one hour ago, pk_held, stored by a release whose move
-- was refused, and an internal draft), app2 (g2, client review; pk2 released), app_d (g3, drafting; pk_d released before it was sent back) and app_o
-- (g4, client review on the outside track; pk_o). In Wy: app_y (g5, client review; pk_y released). Every package is stored as a platform_export.

insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
  (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
          ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
          ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u)
  where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('Xylo Farms'), ('Yarrow Mills')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || left(name, 1) from companies;
insert into grant_workspaces (client_id, company_id, primary_contact_id)
  select k.client_id, k.id, c.id from companies k join contacts c on c.company_id = k.id;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('Xylo Farms', '44444444-4444-4444-4444-444444444444'), ('Yarrow Mills', '66666666-6666-6666-6666-666666666666')) v (n, u) on v.n = k.name;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  select 'grants_gov', g, 'live', 'https://api.grants.gov', 'Rural grant ' || g, 'https://grants.gov/search-results-detail/' || g, 'posted', 'h-' || g
  from unnest(array['g1', 'g2', 'g3', 'g4', 'g5']) g;

create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.v(p_name text) returns grant_application_versions language sql stable security definer as $$
  select * from public.grant_application_versions where id = pg_temp.id(p_name) $$;
create function pg_temp.hex(p_char text) returns text language sql immutable as $$ select repeat(p_char, 64) $$;

with a as (
  insert into grant_applications (client_id, workspace_id, opportunity_id, stage, prep_track, eligibility_decision, lead_user_id)
  select w.client_id, w.id, o.id, case when o.source_id = 'g3' then 'drafting' else 'client_review' end, case when o.source_id = 'g4' then 'outside' end,
         'eligible', case when k.name = 'Xylo Farms' then '44444444-4444-4444-4444-444444444444'::uuid end
  from grant_opportunities o join companies k on k.name = case when o.source_id = 'g5' then 'Yarrow Mills' else 'Xylo Farms' end
  join grant_workspaces w on w.company_id = k.id
  returning id, opportunity_id)
insert into ids select case o.source_id when 'g1' then 'app1' when 'g2' then 'app2' when 'g3' then 'app_d' when 'g4' then 'app_o' else 'app_y' end, a.id
from a join grant_opportunities o on o.id = a.opportunity_id;
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'phase3', 'live', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed' from grant_applications a;
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'live' from grant_writer_inputs i;

-- a client package of an application's proposal, stored as grant_export_store leaves it, released p_hours ago (null: never)
create function pg_temp.pack(p_name text, p_app text, p_hours int) returns void language plpgsql as $$
declare
  a grant_applications;
  v_company bigint; v_vault bigint; v_doc bigint; v_id bigint;
begin
  select x.* into a from grant_applications x where x.id = pg_temp.id(p_app);
  select company_id into v_company from grant_workspaces where id = a.workspace_id;
  insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  values (a.client_id, v_company, 'grant_evidence', 'grant-package-' || (select count(*) + 1 from vault_documents) || '.zip', 'application/zip', 10, 'stored', 'staff',
          a.client_id || '/' || gen_random_uuid()) returning id into v_vault;
  perform set_config('app.grant_export_storing', 'on', true);
  insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, text_status)
  values (a.client_id, v_company, a.workspace_id, v_vault, 'platform_export', 'no_text') returning id into v_doc;
  perform set_config('app.grant_export_storing', '', true);
  insert into grant_exports (client_id, workspace_id, proposal_id, purpose, format, manifest, manifest_hash, content_hash, grant_document_id, data_origin, created_by,
                             consumed_at)
  select a.client_id, a.workspace_id, p.id, 'client_package', 'zip', '{}', repeat('d', 64), repeat('e', 64), v_doc, 'live', '11111111-1111-1111-1111-111111111111',
         now() - make_interval(hours => p_hours)
  from grant_proposals p where p.application_id = a.id returning id into v_id;
  insert into ids values (p_name, v_id), ('doc_' || p_name, v_vault);
end $$;
select pg_temp.pack('pk_old', 'app1', 2), pg_temp.pack('pk', 'app1', 1), pg_temp.pack('pk_held', 'app1', null), pg_temp.pack('pk2', 'app2', 1),
       pg_temp.pack('pk_d', 'app_d', 1), pg_temp.pack('pk_o', 'app_o', 1), pg_temp.pack('pk_y', 'app_y', 1);
insert into grant_exports (client_id, workspace_id, proposal_id, purpose, format, manifest, manifest_hash, content_hash, data_origin)
  select p.client_id, p.workspace_id, p.id, 'internal_draft', 'pdf', '{}', repeat('d', 64), repeat('f', 64), 'live' from grant_proposals p
  where p.application_id = pg_temp.id('app1');
insert into ids select 'draft', id from grant_exports where purpose = 'internal_draft';
-- two of the customer's own files, in Wx
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k.client_id, k.id, 'business_document', v.n, 'application/pdf', 10, 'stored', 'staff', k.client_id || '/' || gen_random_uuid()
  from companies k, (values ('x-form-1.pdf'), ('x-file-1.pdf')) v (n) where k.name = 'Xylo Farms';
insert into ids select regexp_replace(file_name, '-1.pdf$', ''), id from vault_documents where file_name like 'x-%';
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select w.client_id, w.company_id, w.id, d.id, 'other' from vault_documents d join grant_workspaces w on w.company_id = d.company_id where d.file_name like 'x-%';

-- ---------------------------------------------------------------- the column (B4-d)

select col_type_is('public', 'grant_application_versions', 'export_ref', 'bigint', 'export_ref is the export''s id');
select fk_ok('public', 'grant_application_versions', array['workspace_id', 'export_ref'], 'public', 'grant_exports', array['workspace_id', 'id'],
  'and a foreign key inside the workspace');
select is(array[has_function_privilege('authenticated', 'public.grant_version_from_release(bigint, bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_version_from_release(bigint, bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_version_from_release(bigint, bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_version_begin(bigint, bigint, text, bigint)', 'execute')],
  array[true, false, false, false], 'members call it; anonymous and the service role do not');

-- ---------------------------------------------------------------- who, and which package (B4-a)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk'))$$, 'GR004', null, 'assigned staff cannot use the released package (GR004)');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk'))$$, '42501', null, 'nor staff of another workspace of the client');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk'))$$, '42501', null, 'nor an owner of another agency');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_version_from_release(-1, pg_temp.id('pk'))$$, '42501', null, 'nor anyone an application that is not there');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk_old'))$$, '22023', null, 'an earlier release''s package is refused');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk_held'))$$, '22023', null, 'and a package stored but never released');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), pg_temp.id('draft'))$$, '22023', null, 'and an internal draft');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk2'))$$, '22023', null, 'and another application''s package');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk_y'))$$, '22023', null, 'and another workspace''s');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), null)$$, '22023', null, 'and none');
select throws_ok($$select grant_version_from_release(pg_temp.id('app_d'), pg_temp.id('pk_d'))$$, '22023', null, 'nothing is used once the writing went back to drafting');
select throws_ok($$select grant_version_from_release(pg_temp.id('app_o'), pg_temp.id('pk_o'))$$, '22023', null, 'nor on the outside track');
reset role;
update grant_workspaces set status = 'archived' where id = (select workspace_id from grant_applications where id = pg_temp.id('app1'));
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk'))$$, 'GR014', null, 'nor in an archived workspace');
reset role;
update grant_workspaces set status = 'active' where status = 'archived';
select is((select count(*) from grant_application_versions), 0::bigint, 'the refusals made no version');

-- ---------------------------------------------------------------- the released package becomes version 1

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$insert into ids select 'v1', grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk'))$$, 'the owner uses the released package');
reset role;
select is((select row(status, version_no, source, export_ref, grant_document_id, file_name, test_data, created_by)::text from pg_temp.v('v1')),
  row('fingerprinting', 1, 'platform_export', pg_temp.id('pk'), pg_temp.id('doc_pk'), 'Xylo-Farms-Rural-grant-g1-client-package-v1.zip', false,
      '11111111-1111-1111-1111-111111111111'::uuid)::text, 'version 1 is the stored package, by the owner, live data, named by its customer, its grant and number (S M-4, M-d)');
select is(array[private.grant_package_name('Café & Co: Rural “Press” Grant', 2), private.grant_package_name('地方創生', 3), private.grant_package_name(repeat('Long title ', 20), 1),
                private.grant_package_name(null, 1)],
  array['Cafe-Co-Rural-Press-Grant-client-package-v2.zip', 'application-client-package-v3.zip',
        left(btrim(replace(repeat('Long title ', 20), ' ', '-'), '-'), 80) || '-client-package-v1.zip', 'application-client-package-v1.zip'],
  'letters, digits and hyphens only, at most 80 of the title, never empty');
select is(array[has_function_privilege('authenticated', 'private.grant_package_name(text, int)', 'execute'),
                has_function_privilege('service_role', 'private.grant_package_name(text, int)', 'execute'),
                has_function_privilege('anon', 'private.grant_package_name(text, int)', 'execute')], array[false, false, false], 'the helper is SQL''s only');
select is((select after from audit_log where action = 'grant_version.begin' and object_id = pg_temp.id('v1')::text),
  jsonb_build_object('application_id', pg_temp.id('app1'), 'version_no', 1, 'source', 'platform_export', 'grant_document_id', pg_temp.id('doc_pk'),
                     'export_ref', pg_temp.id('pk'), 'superseded', '[]'::jsonb), 'audited with the export it is (ids only)');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk')), pg_temp.id('v1'), 'asked for again, the same version comes back (a retry is safe)');
select throws_ok($$select grant_version_from_release(pg_temp.id('app2'), pg_temp.id('pk'))$$, '22023', null, 'never for another application');
reset role;
select is((select count(*) from grant_application_versions where application_id = pg_temp.id('app1')), 1::bigint, 'and no second version is made');
set local role service_role;
select lives_ok($$select grant_version_fingerprint_set(pg_temp.id('v1'), pg_temp.hex('a'), 4096)$$, 'its stored file is fingerprinted');
reset role;
select is((pg_temp.v('v1')).status, 'registered', 'and registered');
select is((select count(*) from notifications where engine_key like 'gops:version_ready:' || pg_temp.id('v1') || ':%'), 0::bigint,
  'no one is told it waits for the approval the release itself gives');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_version_internal_approve(pg_temp.id('v1'), 'Read it all.')$$, 'GR004', null, 'staff cannot approve it inside the agency');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_version_internal_approve(pg_temp.id('v1'), 'Read every section and the budget.')$$, 'the owner''s release approves it, with the release''s note');
reset role;
select is((select row(status, internal_approved_by, internal_note)::text from pg_temp.v('v1')),
  row('internal_approved', '11111111-1111-1111-1111-111111111111'::uuid, 'Read every section and the budget.')::text, 'it reads as approved inside the agency');
select is((select array_agg(user_id::text) from notifications where engine_key like 'gops:version_approved:' || pg_temp.id('v1') || ':%'),
  array['44444444-4444-4444-4444-444444444444'], 'the lead is told: next, the client''s written approval');

-- ---------------------------------------------------------------- grant_version_begin takes no made-up export (B4-a)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_version_begin(pg_temp.id('app2'), pg_temp.id('doc_pk2'), 'platform_export', pg_temp.id('pk2'))$$, 'GR004', null,
  'staff cannot register the released package by the other door either (S M-1)');
select is((select count(*) from grant_application_versions where application_id = pg_temp.id('app2')), 0::bigint, 'and nothing is registered or replaced');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_version_begin(pg_temp.id('app2'), pg_temp.id('x-file'), 'platform_export', 999999)$$, '22023', null, 'an export id that is not there');
select throws_ok($$select grant_version_begin(pg_temp.id('app2'), pg_temp.id('x-file'), 'platform_export', null)$$, '22023', null, 'or none');
select throws_ok($$select grant_version_begin(pg_temp.id('app2'), pg_temp.id('x-file'), 'outside_upload', pg_temp.id('pk2'))$$, '22023', null, 'an upload has none');
select throws_ok($$select grant_version_begin(pg_temp.id('app2'), pg_temp.id('x-file'), 'platform_export', pg_temp.id('pk2'))$$, '22023', null,
  'the released package with another file');
select throws_ok($$select grant_version_begin(pg_temp.id('app2'), pg_temp.id('doc_pk'), 'platform_export', pg_temp.id('pk'))$$, '22023', null,
  'another application''s released package');
select throws_ok($$select grant_version_begin(pg_temp.id('app1'), pg_temp.id('doc_pk_held'), 'platform_export', pg_temp.id('pk_held'))$$, '22023', null,
  'a package never released');
select throws_ok($$select grant_version_begin(pg_temp.id('app1'), pg_temp.id('doc_pk_held'), 'outside_upload', null)$$, '22023', null,
  'nor as an upload: a package made here is registered only by its release');
select throws_ok($$select grant_version_begin(pg_temp.id('app1'), pg_temp.id('doc_pk2'), 'outside_upload', null)$$, '22023', null,
  'nor another application''s package as an upload');
select lives_ok($$insert into ids select 'v2', grant_version_begin(pg_temp.id('app2'), pg_temp.id('doc_pk2'), 'platform_export', pg_temp.id('pk2'))$$,
  'the application''s own released package is registered (contract C-2)');
select is(grant_version_begin(pg_temp.id('app2'), pg_temp.id('doc_pk2'), 'platform_export', pg_temp.id('pk2')), pg_temp.id('v2'), 'once');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'v2b', grant_version_begin(pg_temp.id('app2'), pg_temp.id('x-file'), 'outside_upload', null)$$,
  'a file uploaded by hand at client review stays possible (B4-f)');
reset role;
select is((pg_temp.v('v2')).status, 'superseded', 'and replaces the version before it');
select throws_ok($$insert into grant_application_versions (client_id, workspace_id, application_id, version_no, source, export_ref, grant_document_id, file_name, test_data)
                   select client_id, workspace_id, id, 9, 'platform_export', pg_temp.id('pk_y'), pg_temp.id('x-file'), 'x-file-1.pdf', false from grant_applications
                   where id = pg_temp.id('app1')$$, '23503', null, 'the table itself takes only an export of the version''s workspace');
select throws_ok($$delete from grant_exports where id = pg_temp.id('pk')$$, '23503', null, 'a registered package is never removed alone');

-- ---------------------------------------------------------------- released again: a new version, and the old one never approved meanwhile

create function pg_temp.ap(p_version text) returns jsonb language sql stable as $$
  select jsonb_build_object('version_id', pg_temp.id(p_version), 'decision', 'approved', 'approver_contact_id', (select id from public.contacts where first_name = 'cX'),
           'approver_name', 'Dana Xylo', 'approver_title', 'Owner', 'authority_confirmed', true, 'method', 'signed_document',
           'evidence_document_id', pg_temp.id('x-form'), 'client_decided_at', now(), 'client_decided_tz', 'America/Chicago') $$;
-- sent back and released again: pk_held is consumed now, after version 1 was registered
update grant_application_versions set created_at = now() - interval '30 minutes' where id = pg_temp.id('v1');
update grant_exports set consumed_at = now() - interval '20 minutes' where id = pg_temp.id('pk_held');
select pg_temp.pack('pk_spare', 'app2', null); -- stored, never released, and no version
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v1'))$$, 'GR504', null,
  'the client''s approval of the version before the newest release is refused until its package is used');
select lives_ok($$select grant_client_approval_record(pg_temp.ap('v1') || '{"decision": "changes_requested", "method": "phone", "evidence_document_id": null, "note": "Change the budget page."}')$$,
  'a note of the changes asked for is not an approval, so it is recorded');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$insert into ids select 'v3', grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk_held'))$$, 'the new package is used');
reset role;
select is((select row(version_no, status, export_ref)::text from pg_temp.v('v3')), row(2, 'fingerprinting', pg_temp.id('pk_held'))::text, 'as version 2');
select is((pg_temp.v('v1')).status, 'superseded', 'which replaces version 1');
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v3'), pg_temp.hex('b'), 4096);
reset role;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_version_internal_approve(pg_temp.id('v3'), 'Read the changed budget page.');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v1'))$$, 'GR504', null, 'the replaced version is never approved');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v3') || jsonb_build_object('evidence_document_id', pg_temp.id('doc_pk_spare')))$$, 'GR506', null,
  'a package made here is never the client''s written approval (S M-2)');
-- I4: the package was released 20 minutes ago and became version 2 now (its registration failed first); the client may decide from the release on
select throws_like($$select grant_client_approval_record(pg_temp.ap('v3') || jsonb_build_object('client_decided_at', now() - interval '22 minutes'))$$,
  'The client decided before this package was released (%). Enter the date of their decision on this version.', 'a decision before the release is refused, naming it');
select throws_ok($$select grant_client_approval_record(pg_temp.ap('v3') || jsonb_build_object('client_decided_at', now() - interval '22 minutes'))$$, '22023', null, 'as 22023');
select lives_ok($$select grant_client_approval_record(pg_temp.ap('v3') || jsonb_build_object('client_decided_at', date_trunc('minute', now() - interval '20 minutes')))$$,
  'the client approves the new one, in the minute it was released');
reset role;
select is((select stage from grant_applications where id = pg_temp.id('app1')), 'ready_to_submit', 'and it is ready to submit');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(grant_version_from_release(pg_temp.id('app1'), pg_temp.id('pk_held')), pg_temp.id('v3'), 'a late retry still gives the same version and moves nothing');
reset role;
select is((select stage from grant_applications where id = pg_temp.id('app1')), 'ready_to_submit', 'the stage stays');
-- an uploaded file keeps its rule, from its registration, cut to the minute too: the form takes whole minutes
update grant_application_versions set status = 'internal_approved', fingerprint = pg_temp.hex('c'), byte_size = 10, internal_approved_by = '11111111-1111-1111-1111-111111111111',
  internal_approved_at = now(), created_at = date_trunc('minute', now()) - interval '1 second'
where id = pg_temp.id('v2b');
create function pg_temp.chg(p_at timestamptz) returns jsonb language sql stable as $$
  select pg_temp.ap('v2b') || jsonb_build_object('decision', 'changes_requested', 'method', 'phone', 'evidence_document_id', null, 'client_decided_at', p_at) $$;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.chg(date_trunc('minute', now()) - interval '2 minutes'))$$, '22023',
  'The client decided before this version was registered. Enter the date of their decision on this version.', 'a decision the minute before an uploaded file was registered is refused');
select lives_ok($$select grant_client_approval_record(pg_temp.chg(date_trunc('minute', now()) - interval '1 minute'))$$, 'one in the same minute is taken');
reset role;

select * from finish();
rollback;
