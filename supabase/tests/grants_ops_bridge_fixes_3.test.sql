begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(15);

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

-- Phase 5 bridges B4 and B6, fix round 3 (task-b456-fix-3-brief.md, review-fix2.md; docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md):
-- I-A, what reads a written application's grant record again and whether its source still gives it (public.grant_record_reads,
-- public.grant_opportunity_source_missing); ruling 2, a review round that stops at internal review; m5, a release's own version comes back by either door;
-- m7, the package's name holds the applicant's legal name. Fixtures (superuser; rolled back): agency 1: O owner, S1 staff on Wx (Xylo Farms) of client F,
-- S2 staff of client F on no workspace; agency 2: O2 owner. Live grants, each with an application in Wx, written (drafting) unless named: gq (Grants.gov,
-- a detail read queued, an earlier one failed 30 hours ago), ga (Grants.gov, a read done 30 hours ago, at internal review), gm (Grants.gov, which said it
-- has no such record after it last gave it), sam (SAM.gov, its sync finished a run four days after the record was last read), ca (the California portal,
-- its last run finished 12 hours after the record was read), gr (Grants.gov, at client review, with a released package).

insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
  (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
          ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies where name = 'agency-1';
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, v.u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u);
insert into companies (client_id, name) select id, 'Xylo Farms' from clients;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
insert into grant_workspaces (client_id, company_id, primary_contact_id) select k.client_id, k.id, c.id from companies k join contacts c on c.company_id = k.id;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '44444444-4444-4444-4444-444444444444' from grant_workspaces;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, retrieved_at, last_verified_at)
  select v.k, v.g, 'live', 'https://api.example.gov', 'Rural grant ' || v.g, 'https://grants.gov/search-results-detail/' || v.g, v.s, 'h-' || v.g,
         now() - interval '5 days', now() - interval '5 days'
  from (values ('grants_gov', 'gq', 'posted'), ('grants_gov', 'ga', 'posted'), ('grants_gov', 'gm', 'posted'), ('sam_listings', 'sam', 'active'),
               ('ca_grants_portal', 'ca', 'active'), ('grants_gov', 'gr', 'posted')) v (k, g, s);
update grant_opportunities set source_missing_at = now() - interval '1 day' where source_id = 'gm';
-- fix round 4 (I-1), round 5 (review-fix4.md I-A): a run that started after the record's last read, did not list it and read every listing's id
update grant_sources set last_success_at = now() - interval '1 day', last_run_started_at = now() - interval '1 day' - interval '10 minutes', last_run_skipped = 0
where key = 'sam_listings';
update grant_sources set last_success_at = now() - interval '5 days' + interval '12 hours' where key = 'ca_grants_portal';

create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;

with a as (
  insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, case o.source_id when 'ga' then 'internal_review' when 'gr' then 'client_review' else 'drafting' end,
         case o.source_id when 'gr' then 'eligible' else 'needs_verification' end
  from grant_opportunities o, grant_workspaces w
  returning id, opportunity_id)
insert into ids select o.source_id, a.id from a join grant_opportunities o on o.id = a.opportunity_id;
insert into grant_jobs (kind, payload, dedupe_key, run_after, status, created_at)
  select 'fetch_detail', jsonb_build_object('opportunity_id', o.id), 'fetch_detail:' || o.id, v.r, v.st, v.c
  from grant_opportunities o join (values ('gq', now() + interval '10 minutes', 'queued', now() - interval '1 minute'),
                                          ('gq', now() - interval '30 hours', 'failed', now() - interval '30 hours'),
                                          ('ga', now() - interval '30 hours', 'done', now() - interval '30 hours')) v (g, r, st, c) on v.g = o.source_id;
-- the research of each application; gr's names the applicant's legal name
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'phase3', 'live', '{}',
         (case when a.id = pg_temp.id('gr')
               then '{"packet": {"client": {"facts": [{"fieldKey": "state", "value": "CA"}, {"fieldKey": "legal_name", "value": "Xylo Farms Holdings LLC"}]}}}'
               else '{}' end)::jsonb, repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a;
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'live' from grant_writer_inputs i;

-- ---------------------------------------------------------------- what reads the record again (I-A)

create function pg_temp.reads() returns text language sql as $$
  select coalesce(string_agg(i.name || ' ' || (r.read_after is not null) || ' ' || (r.asked_at is not null) || ' ' || r.gone, ', ' order by i.name), '')
  from public.grant_record_reads(array(select id from ids where name in ('gq', 'ga', 'gm', 'sam', 'ca'))) r join ids i on i.id = r.application_id $$;
create function pg_temp.job(p_app text, p_status text) returns public.grant_jobs language sql stable security definer as $$
  select j.* from public.grant_jobs j join public.grant_applications a on j.dedupe_key = 'fetch_detail:' || a.opportunity_id
  where a.id = pg_temp.id(p_app) and j.status = p_status $$;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.reads(), 'ca false false false, ga false true false, gm false false true, gq true true false, sam false false true',
  'a read that waits, the newest one asked for, and a source that no longer gives the record: Grants.gov said so, or SAM.gov ran whole a day after it was read');
select is((select row(r.read_after, r.asked_at)::text from grant_record_reads(array[pg_temp.id('gq')]) r),
  row((pg_temp.job('gq', 'queued')).run_after, (pg_temp.job('gq', 'queued')).created_at)::text,
  'when the waiting read runs, and when the newest read was asked for (queueDetailFetch asks once a day)');
select is((select r.asked_at from grant_record_reads(array[pg_temp.id('ga')]) r), (pg_temp.job('ga', 'done')).created_at, 'a read that ended counts as asked for');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.reads(), 'ca false false false, ga false true false, gm false false true, gq true true false, sam false false true', 'staff on the workspace read the same');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.reads(), '', 'staff on another workspace nothing');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.reads(), '', 'nor another agency''s owner');
select set_config('request.jwt.claims', jsonb_build_object('sub', '11111111-1111-1111-1111-111111111111', 'session_id', '11111111-1111-1111-1111-111111111111', 'aal', 'aal1')::text, true);
select is(pg_temp.reads() || (select count(*) from grant_record_reads(null)) || (select count(*) from grant_record_reads('{}')), '00',
  'nor a session without the second step; and nothing for no application');
reset role;

-- Grants.gov answers that it has no such record (fetch-detail.ts), and later gives it again
set local role service_role;
select grant_opportunity_source_missing((select opportunity_id from grant_applications where id = pg_temp.id('ga')));
reset role;
update grant_opportunities set retrieved_at = now() where source_id = 'gm'; -- as an upsert leaves it
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.reads(), 'ca false false false, ga false true true, gm false false false, gq true true false, sam false false true',
  'it says so only until the source gives the record again');
reset role;
select is((select source_missing_at from grant_opportunities where source_id = 'ga'), now(), 'when it said so, by the database''s clock');
select is(array(select r || ' ' || has_function_privilege(r, f, 'execute') from unnest(array['anon', 'authenticated', 'service_role']) r,
                unnest(array['public.grant_record_reads(bigint[])', 'public.grant_opportunity_source_missing(bigint)']) f order by f, r),
  array['anon false', 'authenticated false', 'service_role true', 'anon false', 'authenticated true', 'service_role false'],
  'members read; only the worker records what a source said');

-- ---------------------------------------------------------------- a review round the research stopped (ruling 2)

insert into grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope, requested_by)
  select p.client_id, p.workspace_id, p.id, 2, p.input_id, array[1], repeat('f', 64), 'full_drafting', '44444444-4444-4444-4444-444444444444'
  from grant_proposals p where p.application_id in (pg_temp.id('gq'), pg_temp.id('ga'));
select private.grant_review_ended(r.id, r.client_id, 'stale') from grant_reviews r;
create function pg_temp.told(p_app text) returns text language sql stable as $$
  select n.text from public.notifications n join public.grant_proposals p on n.engine_key = 'grant_review:' || p.id || ':44444444-4444-4444-4444-444444444444'
  where p.application_id = pg_temp.id(p_app) $$;
select is(pg_temp.told('ga'), 'Review round 2 stopped. The research changed. Send the writing back to drafting first, then take the new research there.',
  'at internal review the notice says to send the writing back first, as the writing pages'' note does');
select is(pg_temp.told('gq'), 'Review round 2 stopped. The research changed. Take the new research to go on.', 'at drafting as before');

-- ---------------------------------------------------------------- a released package's version (m5, m7)

-- gr's client package, released 48 hours ago, stored as grant_export_store leaves it; its manifest names the research it was made from
do $$
declare
  a grant_applications;
  v_company bigint; v_vault bigint; v_doc bigint; v_id bigint;
begin
  select x.* into a from grant_applications x where x.id = pg_temp.id('gr');
  select company_id into v_company from grant_workspaces where id = a.workspace_id;
  insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  values (a.client_id, v_company, 'grant_evidence', 'grant-package-1.zip', 'application/zip', 10, 'stored', 'staff', a.client_id || '/' || gen_random_uuid())
  returning id into v_vault;
  perform set_config('app.grant_export_storing', 'on', true);
  insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, text_status)
  values (a.client_id, v_company, a.workspace_id, v_vault, 'platform_export', 'no_text') returning id into v_doc;
  perform set_config('app.grant_export_storing', '', true);
  insert into grant_exports (client_id, workspace_id, proposal_id, purpose, format, manifest, manifest_hash, content_hash, grant_document_id, data_origin, created_by,
                             consumed_at)
  select a.client_id, a.workspace_id, p.id, 'client_package', 'zip', jsonb_build_object('inputId', p.input_id), repeat('d', 64), repeat('e', 64), v_doc, 'live',
         '11111111-1111-1111-1111-111111111111', now() - interval '48 hours'
  from grant_proposals p where p.application_id = a.id returning id into v_id;
  insert into ids values ('pk', v_id), ('doc_pk', v_vault);
  insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  values (a.client_id, v_company, 'business_document', 'x-file-1.pdf', 'application/pdf', 10, 'stored', 'staff', a.client_id || '/' || gen_random_uuid())
  returning id into v_vault;
  insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) values (a.client_id, v_company, a.workspace_id, v_vault, 'other');
  insert into ids values ('x-file', v_vault);
end $$;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'v_pk', grant_version_from_release(pg_temp.id('gr'), pg_temp.id('pk'));
reset role;
select is((select file_name from grant_application_versions where id = pg_temp.id('v_pk')), 'Xylo-Farms-Holdings-LLC-Rural-grant-gr-client-package-v1.zip',
  'named by the applicant''s legal name the package itself uses, and the grant (the company''s name only with none on file: fixes_2)');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v_up', grant_version_begin(pg_temp.id('gr'), pg_temp.id('x-file'), 'outside_upload', null); -- a file uploaded by hand since
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(grant_version_begin(pg_temp.id('gr'), pg_temp.id('doc_pk'), 'platform_export', pg_temp.id('pk')), pg_temp.id('v_pk'),
  'asked for again by the other door, the release''s own version comes back, as grant_version_from_release gives it');
select throws_ok($$select grant_version_begin(pg_temp.id('gr'), pg_temp.id('x-file'), 'platform_export', pg_temp.id('pk'))$$, '22023', null,
  'never for another file named as the package');
reset role;

select * from finish();
rollback;
