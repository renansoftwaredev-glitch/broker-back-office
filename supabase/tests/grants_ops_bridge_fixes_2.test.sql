begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(12);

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

-- Phase 5 bridge B4, fix round 2 (task-b456-fix-2-brief.md; docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md): M-f, a release
-- that a newer version came after is no version any more; M-b, a package made here is the evidence of no decision; M-c, the approval's audit row names the
-- file the client holds; M-d, the package's name. Fixtures (superuser; rolled back): agency 1: O owner, S1 staff on Wx (Xylo Farms) of client F. Live grants
-- g1 and g2. Applications at client review in Wx, each with a client package released 48 hours ago: hand (g1, a file uploaded by hand 36 hours ago) and
-- used (g2, its package registered as its version; pk_spare, a package of its proposal stored and never released).

insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
  (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'Xylo Farms' from clients;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
insert into grant_workspaces (client_id, company_id, primary_contact_id) select k.client_id, k.id, c.id from companies k join contacts c on c.company_id = k.id;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '44444444-4444-4444-4444-444444444444' from grant_workspaces;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  select 'grants_gov', g, 'live', 'https://api.grants.gov', 'Rural grant ' || g, 'https://grants.gov/search-results-detail/' || g, 'posted', 'h-' || g
  from unnest(array['g1', 'g2']) g;

create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;

with a as (
  insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'client_review', 'eligible' from grant_opportunities o, grant_workspaces w
  returning id, opportunity_id)
insert into ids select case o.source_id when 'g1' then 'hand' else 'used' end, a.id from a join grant_opportunities o on o.id = a.opportunity_id;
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
select pg_temp.pack('pk_hand', 'hand', 48), pg_temp.pack('pk_used', 'used', 48), pg_temp.pack('pk_spare', 'used', null);
-- two of the customer's own files: a final file uploaded by hand, and the client's signed form
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k.client_id, k.id, 'business_document', v.n, 'application/pdf', 10, 'stored', 'staff', k.client_id || '/' || gen_random_uuid()
  from companies k, (values ('x-file-1.pdf'), ('x-form-1.pdf')) v (n);
insert into ids select regexp_replace(file_name, '-1.pdf$', ''), id from vault_documents where file_name like 'x-%';
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select w.client_id, w.company_id, w.id, d.id, 'other' from vault_documents d join grant_workspaces w on w.company_id = d.company_id where d.file_name like 'x-%';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v_hand', grant_version_begin(pg_temp.id('hand'), pg_temp.id('x-file'), 'outside_upload', null);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'v_used', grant_version_from_release(pg_temp.id('used'), pg_temp.id('pk_used'));
reset role;
update grant_application_versions set created_at = now() - interval '36 hours' where id = pg_temp.id('v_hand');

-- ---------------------------------------------------------------- a release a newer version came after (M-f, security m2)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_version_from_release(pg_temp.id('hand'), pg_temp.id('pk_hand'))$$, '22023',
  'A file uploaded after this package was released is the newest version. To use the released package instead, withdraw that version first.',
  'a release a file uploaded by hand came after is no version any more (Probe B)');
select throws_ok($$select grant_version_begin(pg_temp.id('hand'), pg_temp.id('doc_pk_hand'), 'platform_export', pg_temp.id('pk_hand'))$$, '22023', null, 'by the other door neither');
select is(grant_version_from_release(pg_temp.id('used'), pg_temp.id('pk_used')), pg_temp.id('v_used'), 'its own version still comes back when asked for again');
reset role;
select is((select count(*) from private.grant_package_waiting(pg_temp.id('hand'))), 0::bigint, 'as the reminder and My grant work read it: nothing waits');
select is((select row(status, version_no)::text from grant_application_versions where id = pg_temp.id('v_hand')), row('fingerprinting', 1)::text,
  'and the uploaded file stays the version');
update grant_application_versions set status = 'withdrawn', withdrawn_at = now(), withdrawn_note = 'Uploaded by mistake.' where id = pg_temp.id('v_hand');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$insert into ids select 'v_hand_pk', grant_version_from_release(pg_temp.id('hand'), pg_temp.id('pk_hand'))$$,
  'once that version is withdrawn, the release is the one to use again');
reset role;

-- ---------------------------------------------------------------- the package's name (M-d, security m4)

select is((select file_name from grant_application_versions where id = pg_temp.id('v_used')), 'Xylo-Farms-Rural-grant-g2-client-package-v1.zip',
  'named by the customer and the grant, so two customers'' packages for one grant differ');
select is(private.grant_package_name('Straße Æble Œuvre Øst Łódź Ðorđe Þing ı', 4), 'Strasse-AEble-OEuvre-Ost-Lodz-Dorde-THing-i-client-package-v4.zip',
  'letters NFKD does not take apart are written as asciiName writes them');

-- ---------------------------------------------------------------- the client's decision on a released package (M-b, M-c, security m1, m3)

update grant_application_versions set status = 'internal_approved', fingerprint = repeat('c', 64), byte_size = 10, internal_approved_by = '11111111-1111-1111-1111-111111111111',
  internal_approved_at = now() where id = pg_temp.id('v_used');
create function pg_temp.ap(p jsonb) returns jsonb language sql stable as $$
  select jsonb_build_object('version_id', pg_temp.id('v_used'), 'decision', 'approved', 'approver_contact_id', (select id from public.contacts where first_name = 'cX'),
           'approver_name', 'Dana Xylo', 'approver_title', 'Owner', 'authority_confirmed', true, 'method', 'signed_document',
           'evidence_document_id', pg_temp.id('x-form'), 'client_decided_at', now(), 'client_decided_tz', 'America/Chicago') || p $$;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_client_approval_record(pg_temp.ap(jsonb_build_object('decision', 'changes_requested', 'evidence_document_id', pg_temp.id('doc_pk_spare'),
                   'note', 'Change the budget page.')))$$, 'GR506', null, 'a package made here is not the evidence of changes asked for either');
select throws_ok($$select grant_client_approval_record(pg_temp.ap(jsonb_build_object('decision', 'changes_requested', 'method', 'email', 'evidence_document_id', pg_temp.id('doc_pk_spare'),
                   'note', 'Change the budget page.')))$$, 'GR506', null, 'by email neither');
select lives_ok($$insert into ids select 'ap', grant_client_approval_record(pg_temp.ap('{}'))$$, 'the client''s signed form approves it');
reset role;
select is((select after - 'milestone_id' from audit_log where action = 'grant_client_approval.record' and object_id = pg_temp.id('ap')::text),
  jsonb_build_object('version_id', pg_temp.id('v_used'), 'decision', 'approved', 'method', 'signed_document', 'approver_contact_id', (select id from contacts where first_name = 'cX'),
                     'evidence_document_id', pg_temp.id('x-form'), 'stage', 'ready_to_submit', 'fingerprint_approved', repeat('c', 64), 'content_hash', repeat('e', 64)),
  'its audit row names the sealed file''s fingerprint and the hash of the file the client holds');

select * from finish();
rollback;
