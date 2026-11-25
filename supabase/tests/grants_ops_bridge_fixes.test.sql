begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(21);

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

-- Phase 5 bridges B4 and B6, fix round 1 (docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md): M7, the released package that is
-- no version (the daily reminder and My grant work), and I2, the eligibility checks that wait. The other findings' SQL is tested beside what they change
-- (grants_ops_bridge_releases, grants_ops_brief_while_writing, grants_p3_services). Fixtures (superuser; rolled back): agency 1: O owner, A admin, S1
-- staff on Wx (Xylo Farms), S2 staff on Wy (Yarrow Mills), both assigned to client F. Agency 2: O2 owner of client G. Live grants g1 to g6
-- (a client package is live data only). Applications at client review, each with a released package: late (g1, Wx,
-- released two days ago), new (g2, Wx, released an hour ago), used (g3, Wx, its version registered), hand (g4, Wx, a file uploaded by hand since),
-- back (g5, Wx, back at drafting) and y (g6, Wy, released two days ago).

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
  from unnest(array['g1', 'g2', 'g3', 'g4', 'g5', 'g6']) g;

create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;

with a as (
  insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, case when o.source_id = 'g5' then 'drafting' else 'client_review' end, 'eligible'
  from grant_opportunities o join companies k on k.name = case when o.source_id = 'g6' then 'Yarrow Mills' else 'Xylo Farms' end
  join grant_workspaces w on w.company_id = k.id
  returning id, opportunity_id)
insert into ids select case o.source_id when 'g1' then 'late' when 'g2' then 'new' when 'g3' then 'used' when 'g4' then 'hand' when 'g5' then 'back' else 'y' end, a.id
from a join grant_opportunities o on o.id = a.opportunity_id;
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'phase3', 'live', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed' from grant_applications a;
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'live' from grant_writer_inputs i;
-- a client package of an application's proposal, stored as grant_export_store leaves it, released p_hours ago
create function pg_temp.pack(p_app text, p_hours int) returns void language plpgsql as $$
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
  insert into ids values ('pk_' || p_app, v_id);
end $$;
select pg_temp.pack('late', 72), pg_temp.pack('late', 48), pg_temp.pack('new', 1), pg_temp.pack('used', 48), pg_temp.pack('hand', 48), pg_temp.pack('back', 48),
       pg_temp.pack('y', 48);
delete from ids where name = 'pk_late' and id = (select min(id) from ids where name = 'pk_late'); -- the newest release of late
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k.client_id, k.id, 'business_document', 'x-file-1.pdf', 'application/pdf', 10, 'stored', 'staff', k.client_id || '/' || gen_random_uuid()
  from companies k where k.name = 'Xylo Farms';
insert into ids select 'x-file', id from vault_documents where file_name = 'x-file-1.pdf';
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select w.client_id, w.company_id, w.id, d.id, 'other' from vault_documents d join grant_workspaces w on w.company_id = d.company_id where d.file_name = 'x-file-1.pdf';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'v_used', grant_version_from_release(pg_temp.id('used'), pg_temp.id('pk_used'));
insert into ids select 'v_hand', grant_version_begin(pg_temp.id('hand'), pg_temp.id('x-file'), 'outside_upload', null);

-- ---------------------------------------------------------------- My grant work (M7)

create function pg_temp.packages(p_user text) returns text language sql as $$
  select coalesce(string_agg(i.name, ', ' order by i.name), '') from public.grant_ops_my_work((select client_id from public.grant_applications where id = pg_temp.id('late'))) w
  join ids i on i.id = w.application_id and i.name not like 'pk\_%' and i.name not like 'v\_%' and i.name <> 'x-file'
  where w.kind = 'package' $$;
select is(pg_temp.packages('O'), 'late, new, y', 'the owner''s work lists each released package that is no version, at once');
select is((select row(w.stage, w.at, w.version_no, w.overdue, w.test_data)::text from grant_ops_my_work((select client_id from grant_applications where id = pg_temp.id('late'))) w
           where w.kind = 'package' and w.application_id = pg_temp.id('late')),
  (select row('client_review', e.consumed_at, null::int, false, false)::text from grant_exports e where e.id = pg_temp.id('pk_late')),
  'each with when it was released (the newest release)');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(pg_temp.packages('A'), 'late, new, y', 'an admin''s too');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.packages('S1'), '', 'staff cannot use it, so it is not theirs');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.packages('O2'), '', 'nor another agency''s owner''s');
reset role;
select is(array[has_function_privilege('authenticated', 'private.grant_package_waiting(bigint)', 'execute'),
                has_function_privilege('service_role', 'private.grant_package_waiting(bigint)', 'execute'),
                has_function_privilege('anon', 'private.grant_package_waiting(bigint)', 'execute')], array[false, false, false], 'the helper is SQL''s only');

-- ---------------------------------------------------------------- the daily reminder (M7)

select set_config('request.jwt.claims', '', true); -- the runs carry no JWT, as cron's do
create function pg_temp.told(p_app text) returns text[] language sql stable security definer as $$
  select array_agg(n.user_id::text order by n.user_id) from public.notifications n where n.engine_key like 'gops:package_waiting:' || pg_temp.id('pk_' || p_app) || ':%' $$;
set local role service_role;
select is((grant_ops_daily(now()) ->> 'package_waiting')::int, 4, 'a day after the release: one notice per package to the owner and to the admin');
reset role;
select is(pg_temp.told('late'), array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333'], 'the owners and admins, not the staff');
select is((select row(n.text, n.link)::text from notifications n where n.engine_key = 'gops:package_waiting:' || pg_temp.id('pk_late') || ':11111111-1111-1111-1111-111111111111'),
  (select row('The package released to the client for the Xylo Farms application for Rural grant g1 is not a version yet. Open the application and press Use the released package.',
              '/clients/' || a.client_id || '/grants/applications/' || a.id || '#ops-versions')::text from grant_applications a where a.id = pg_temp.id('late')),
  'saying what happened and what to press, with the link to the place');
select is(array[pg_temp.told('new')::text, pg_temp.told('used')::text, pg_temp.told('hand')::text, pg_temp.told('back')::text], array[null, null, null, null]::text[],
  'not within a day, nor once it is a version, nor after a file uploaded by hand since, nor once the writing went back');
set local role service_role;
select is((grant_ops_daily(now() + interval '1 hour') ->> 'package_waiting')::int, 0, 'once per package');
select is((grant_ops_daily(now() + interval '1 day') ->> 'package_waiting')::int, 2, 'and the newer one after its own day');
reset role;
update grant_workspaces set status = 'archived' where company_id = (select id from companies where name = 'Yarrow Mills');
update grant_exports set consumed_at = now() - interval '50 hours' where id = pg_temp.id('pk_y');
delete from notifications where engine_key like 'gops:package_waiting:' || pg_temp.id('pk_y') || ':%';
set local role service_role;
select is((grant_ops_daily(now()) ->> 'package_waiting')::int, 0, 'an archived workspace reminds no one');
reset role;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.packages('O'), 'late, new', 'and is in no one''s work');
reset role;
update grant_workspaces set status = 'active' where status = 'archived';

-- ---------------------------------------------------------------- the checks that wait (I2)

delete from grant_jobs;
insert into grant_jobs (kind, payload, client_id, dedupe_key, run_after, status)
  select 'recheck', jsonb_build_object('application_id', a.id, 'trigger', 'fact_change'), a.client_id, v.k || a.id || v.s, now(), v.st
  from grant_applications a join (values ('late', 'recheck:application:', '', 'queued'), ('new', 'recheck:application:', ':next', 'queued'),
    ('used', 'recheck:application:', '', 'running'), ('hand', 'recheck:application:', '', 'done'), ('y', 'recheck:application:', '', 'queued')) v (n, k, s, st)
    on a.id = pg_temp.id(v.n);
create function pg_temp.waiting() returns text language sql as $$
  select coalesce(string_agg(i.name, ', ' order by i.name), '') from public.grant_rechecks_waiting(array(select id from ids where name in ('late', 'new', 'used', 'hand', 'back', 'y'))) w
  join ids i on i.id = w and i.name in ('late', 'new', 'used', 'hand', 'back', 'y') $$;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.waiting(), 'late, new, used, y', 'queued, queued behind a running one, and running; never one that is done');
select is((select count(*) from grant_rechecks_waiting(null)) + (select count(*) from grant_rechecks_waiting('{}'))
          + (select count(*) from grant_rechecks_waiting(array[pg_temp.id('hand')])), 0::bigint, 'only for the applications asked about');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.waiting(), 'late, new, used', 'staff see only the applications of their workspace');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.waiting(), 'y', 'each their own');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.waiting(), '', 'and a member of another agency none');
select set_config('request.jwt.claims', jsonb_build_object('sub', '11111111-1111-1111-1111-111111111111', 'session_id', '11111111-1111-1111-1111-111111111111', 'aal', 'aal1')::text, true);
select is(pg_temp.waiting(), '', 'nor a session without the second step');
reset role;
select is(array[has_function_privilege('authenticated', 'public.grant_rechecks_waiting(bigint[])', 'execute'),
                has_function_privilege('anon', 'public.grant_rechecks_waiting(bigint[])', 'execute'),
                has_function_privilege('service_role', 'public.grant_rechecks_waiting(bigint[])', 'execute')], array[true, false, false],
  'members call it; anonymous and the service role do not');

select * from finish();
rollback;
