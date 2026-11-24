begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(82);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 22 (spec §5.5, §15.1, §15.6; contract §12 C-2; rulings T19-b, T1-a): exports, the stored client package and the
-- never-read lock on it. Fixtures (superuser; rolled back): agency 1 with O owner, S staff assigned to client F (funding) and its workspace
-- X, S2 staff assigned to F and its workspace Y, U staff not assigned; agency 2 with O2 owner of client G; P signed in, member of no agency
-- (the nearest a partner comes). In X: Af (a fixture grant, input and proposal Pf, at drafting, section Narrative with text and a budget)
-- and Al (a live grant, input and proposal Pl, at internal_review, section Summary with text). F has the grant desk (an internal plan).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_plans (client_id, internal) select id, true from clients where name = 'F';
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'F';
insert into companies (client_id, name)
  select c.id, v.n from clients c join (values ('F', 'X'), ('F', 'Y'), ('G', 'Z')) v (c, n) on v.c = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('X', '44444444-4444-4444-4444-444444444444'), ('Y', '66666666-6666-6666-6666-666666666666')) v (n, u) on v.n = k.name;
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-exp-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/p4e', 'posted', 'h1'),
         ('grants_gov', 'p4-exp-live', 'live', 'A live grant', 'https://grants.gov/search-results-detail/p4e', 'posted', 'h2');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, case o.data_origin when 'fixture' then 'drafting' else 'internal_review' end
  from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o where k.name = 'X' and o.source_id like 'p4-exp-%';
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', case o.data_origin when 'fixture' then 'fixture' else 'phase3' end, o.data_origin, '{}', '{}',
         repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id;
select set_config('app.grants_seed', 'off', true);
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin, plan_confirmed_at)
  select i.client_id, i.workspace_id, i.application_id, i.id, i.data_origin, now() from grant_writer_inputs i;
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys)
  select p.client_id, p.workspace_id, p.id, 1, 'narrative', case p.data_origin when 'fixture' then 'Narrative' else 'Summary' end, array['item:-3']
  from grant_proposals p;
insert into grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count,
                                    ai_derived)
  select s.client_id, s.workspace_id, s.id, n, p.input_id, 'manual_edit', 'staff',
         '{"paragraphs": [{"sentences": [{"id": 1, "text": "This section sets out the work.", "kind": "framing", "cites": []}]}]}', repeat('c', 64), 6, 31, false
  from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id, generate_series(1, 2) n;
update grant_proposal_sections s set current_version_id = (select max(v.id) from grant_section_versions v where v.section_id = s.id);
insert into grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods)
  select client_id, workspace_id, id, 1, input_id, 1 from grant_proposals where data_origin = 'fixture';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- what a call is refused with: its SQLSTATE and its hint, or none
create function pg_temp.refusal(p_sql text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  return 'none';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || ' ' || coalesce(nullif(v_hint, ''), 'no hint');
end $$;
grant execute on function pg_temp.as_user(text), pg_temp.refusal(text) to authenticated, service_role;
create temp table fx as
select (select p.id from grant_proposals p where p.data_origin = 'fixture') as pf,
       (select p.id from grant_proposals p where p.data_origin = 'live') as pl,
       (select p.application_id from grant_proposals p where p.data_origin = 'live') as al,
       (select p.input_id from grant_proposals p where p.data_origin = 'fixture') as inf,
       (select p.input_id from grant_proposals p where p.data_origin = 'live') as inl,
       (select max(v.id) from grant_section_versions v join grant_proposal_sections s on s.id = v.section_id join grant_proposals p on p.id = s.proposal_id
        where p.data_origin = 'fixture') as vf,
       (select min(v.id) from grant_section_versions v join grant_proposal_sections s on s.id = v.section_id join grant_proposals p on p.id = s.proposal_id
        where p.data_origin = 'fixture') as vf_old,
       (select max(v.id) from grant_section_versions v join grant_proposal_sections s on s.id = v.section_id join grant_proposals p on p.id = s.proposal_id
        where p.data_origin = 'live') as vl,
       (select b.id from grant_budgets b) as bf,
       (select w.id from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'X') as wx,
       (select k.id from companies k where k.name = 'X') as kx;
-- a manifest as buildExport's caller writes it (src/lib/grants/writer/export/manifest.ts), with `over` laid over it
create function pg_temp.m(p_proposal bigint, p_input bigint, p_versions bigint[], p_budget bigint, p_origin text, p_purpose text, p_format text,
                          over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('purpose', p_purpose, 'format', p_format, 'proposalId', p_proposal, 'inputId', p_input, 'versionIds', to_jsonb(p_versions),
    'budgetId', p_budget, 'signoffIds', '[]'::jsonb, 'dataOrigin', p_origin, 'createdAt', '2026-11-19T15:00:00.000Z', 'rendererVersion', 'grants-export-1') || over;
$$;
create function pg_temp.draft(over jsonb default '{}', p_format text default 'pdf') returns jsonb language sql as $$
  select pg_temp.m(pf, inf, array[vf], bf, 'fixture', 'internal_draft', p_format, over) from fx;
$$;
create function pg_temp.package(over jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.m(pl, inl, array[vl], null, 'live', 'client_package', 'zip', over) from fx;
$$;
grant select on fx to authenticated, service_role;
grant execute on function pg_temp.m(bigint, bigint, bigint[], bigint, text, text, text, jsonb), pg_temp.draft(jsonb, text), pg_temp.package(jsonb)
  to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;

-- ---------------------------------------------------------------- the table and its functions

select has_table('public', 'grant_exports', 'grant_exports exists');
select is((select relrowsecurity from pg_class where oid = 'public.grant_exports'::regclass), true, 'row-level security is on');
select is(array(select grantee || ':' || privilege_type from information_schema.role_table_grants
                where table_schema = 'public' and table_name = 'grant_exports' and grantee in ('anon', 'authenticated', 'service_role') order by 1),
  array['authenticated:SELECT', 'service_role:SELECT'], 'members and the service role may only select');
select is(array[has_function_privilege('authenticated', 'public.grant_export_create(bigint, jsonb, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_export_downloaded(bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_export_create(bigint, jsonb, text)', 'execute'),
                has_function_privilege('anon', 'public.grant_export_downloaded(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_export_create(bigint, jsonb, text)', 'execute')],
  array[true, true, false, false, false], 'members create and log downloads; anonymous and the service role do neither');
select is(array[has_function_privilege('service_role', 'public.grant_export_store_begin(bigint, text, integer, bytea, text)', 'execute'),
                has_function_privilege('service_role', 'public.grant_export_store(bigint, bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_export_store_begin(bigint, text, integer, bytea, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_export_store(bigint, bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_export_store(bigint, bigint)', 'execute')],
  array[true, true, false, false, false], 'only the service role stores a client package');

-- ---------------------------------------------------------------- an internal draft

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'draft', grant_export_create((select pf from fx), pg_temp.draft(), repeat('d', 64))$$,
  'assigned staff make an internal draft at drafting');
reset role;
select is((select array[e.purpose, e.format, e.data_origin, e.proposal_id::text, e.content_hash, e.created_by::text, (e.grant_document_id is null)::text]
           from grant_exports e where e.id = (select id from ids where name = 'draft')),
  array['internal_draft', 'pdf', 'fixture', (select pf from fx)::text, repeat('d', 64), '44444444-4444-4444-4444-444444444444', 'true'],
  'the row: purpose, format, the proposal''s data origin, the content hash, who made it, no stored copy');
select is((select e.manifest_hash from grant_exports e where e.id = (select id from ids where name = 'draft')),
  encode(sha256(convert_to(private.grant_json_canonical(pg_temp.draft()), 'UTF8')), 'hex'), 'manifest_hash is the sha-256 of the canonical manifest');
select is((select e.manifest from grant_exports e where e.id = (select id from ids where name = 'draft')), pg_temp.draft(), 'the manifest is kept as sent');
select is((select array[count(*)::text, min(a.actor_user_id::text)] from audit_log a where a.action = 'grant_export.create'
           and a.object_type = 'grant_export' and a.object_id = (select id from ids where name = 'draft')::text),
  array['1', '44444444-4444-4444-4444-444444444444'], 'one audit row');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_export_create((select pf from fx), pg_temp.draft('{}', 'docx'), repeat('d', 64))$$, 'a DOCX draft too');
select lives_ok($$select grant_export_create((select pf from fx), pg_temp.m(pf, inf, array[vf_old], null, 'fixture', 'internal_draft', 'pdf'), repeat('d', 64)) from fx$$,
  'a draft may name an earlier version and no budget (ruling T21-a: listed, not blocking)');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft() || jsonb_build_object('proposalId', (select pl from fx)), repeat('d', 64))$$), '22023 manifest',
  'a manifest of another proposal is refused');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft('{"dataOrigin": "live"}'), repeat('d', 64))$$), '22023 manifest',
  'a data origin not the proposal''s is refused (C-8)');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft() || jsonb_build_object('inputId', (select inl from fx)), repeat('d', 64))$$),
  '22023 manifest', 'research not the proposal''s is refused');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft('{"extra": 1}'), repeat('d', 64))$$), '22023 manifest',
  'a key the manifest does not have is refused');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft('{"signoffIds": [1]}'), repeat('d', 64))$$), '22023 manifest',
  'an internal draft names no sign-off (Task 23: a client package names the ones that count)');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft('{"rendererVersion": "grants-export-0"}'), repeat('d', 64))$$),
  '22023 manifest', 'another renderer version is refused');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft('{"createdAt": "yesterday"}'), repeat('d', 64))$$), '22023 manifest',
  'a time that is not an ISO time is refused');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft('{}', 'zip'), repeat('d', 64))$$), '22023 manifest',
  'an internal draft is never a ZIP');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft(), 'not-a-hash')$$), '22023 manifest', 'a content hash that is not sha-256 hex');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft() || jsonb_build_object('versionIds', jsonb_build_array((select vl from fx))), repeat('d', 64))$$),
  '22023 versions', 'a version of another proposal is refused');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft() || jsonb_build_object('versionIds', jsonb_build_array((select vf from fx), (select vf_old from fx))), repeat('d', 64))$$),
  '22023 versions', 'two versions of one section are refused');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft('{"versionIds": [1.5]}'), repeat('d', 64))$$), '22023 versions',
  'a version id that is not a whole number is refused');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft('{"budgetId": 99999999}'), repeat('d', 64))$$), '22023 budget',
  'a budget not the proposal''s is refused');
reset role;

update grant_applications a set stage = 'strategy_approval' from grant_proposals p where p.application_id = a.id and p.id = (select pf from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select grant_export_create((select pf from fx), pg_temp.draft(), repeat('d', 64))$$), '22023 stage', 'no draft before drafting');
reset role;
update grant_applications a set stage = 'client_review' from grant_proposals p where p.application_id = a.id and p.id = (select pf from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_export_create((select pf from fx), pg_temp.draft(), repeat('d', 64))$$, 'a draft at client review (any Phase 4 stage from drafting)');
reset role;
-- fix round 1 (M5, ruling T22-d): from drafting onward, at any later stage
set local session_replication_role = replica; -- the stage alone: Phase 5's guard (grant_ops_stage_guard, GR505) asks for the client's approval
update grant_applications a set stage = 'ready_to_submit' from grant_proposals p where p.application_id = a.id and p.id = (select pf from fx);
set local session_replication_role = origin;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_export_create((select pf from fx), pg_temp.draft(), repeat('d', 64))$$, 'a draft at ready to submit (T22-d)');
reset role;
update grant_applications a set stage = 'withdrawn' from grant_proposals p where p.application_id = a.id and p.id = (select pf from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_export_create((select pf from fx), pg_temp.draft(), repeat('d', 64))$$, 'a draft of a withdrawn application (T22-d)');
reset role;
update grant_applications a set stage = 'drafting' from grant_proposals p where p.application_id = a.id and p.id = (select pf from fx);

-- who may: the five roles who do not reach the workspace, and anonymous
set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_export_create((select pf from fx), pg_temp.draft(), repeat('d', 64))$$, '42501', null, 'unassigned staff: 42501');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_export_create((select pf from fx), pg_temp.draft(), repeat('d', 64))$$, '42501', null, 'staff on another workspace of the client: 42501');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_export_create((select pf from fx), pg_temp.draft(), repeat('d', 64))$$, '42501', null, 'a member of another agency: 42501');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_export_create((select pf from fx), pg_temp.draft(), repeat('d', 64))$$, '42501', null, 'a session in no agency (a partner): 42501');
reset role;
set local role anon;
select throws_ok($$select grant_export_create(1, '{}', repeat('d', 64))$$, '42501', null, 'anonymous: 42501');
reset role;

-- ---------------------------------------------------------------- a client package (GR113, GR102)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_export_create((select pl from fx), pg_temp.package(), repeat('e', 64))$$, 'GR113', 'Only an owner or admin can do this.',
  'staff making a client package: GR113');
select is(pg_temp.refusal($$select grant_export_create((select pl from fx), pg_temp.package('{"format": "pdf"}'), repeat('e', 64))$$), 'GR113 no hint',
  'fix round 1 (M4): staff get GR113 for a package before any check of its manifest');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_export_create((select pf from fx), pg_temp.m(pf, inf, array[vf], bf, 'fixture', 'client_package', 'zip'), repeat('e', 64)) from fx$$,
  'GR102', 'Test data cannot be released to the client or exported as a client package.', 'a fixture proposal''s package: GR102, for an owner too');
-- Task 23 (T22-a): a package needs every release check (grants_p4_approvals.test.sql makes one through them); here the research is not the
-- application's research now (its versions match no row: Task 26c's currency check, ruling S3-h, which took over T23-c's AI rule check)
select is(pg_temp.refusal($$select grant_export_create((select pl from fx), pg_temp.package(), repeat('e', 64))$$), 'GR101 versions',
  'an owner''s client package of live data at internal review needs the release checks (here the research''s currency: GR101)');
select is(pg_temp.refusal($$select grant_export_create((select pl from fx), pg_temp.package('{"format": "pdf"}'), repeat('e', 64))$$), '22023 manifest',
  'a client package is always a ZIP');
reset role;
-- Task 28 fix round 1 (I1, eval W8): GR102 on each other branch of the package's data-origin check, each row restored after
select set_config('app.grants_seed', 'on', true);
update grant_writer_inputs set origin = 'fixture', data_origin = 'fixture' where id = (select inl from fx);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.refusal($$select grant_export_create((select pl from fx), pg_temp.package(), repeat('e', 64))$$), 'GR102 no hint',
  'a live proposal over fixture research: GR102');
reset role;
update grant_writer_inputs set origin = 'phase3', data_origin = 'live' where id = (select inl from fx);
update grant_opportunities set data_origin = 'fixture' where id = (select a.opportunity_id from grant_applications a where a.id = (select al from fx));
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.refusal($$select grant_export_create((select pl from fx), pg_temp.package(), repeat('e', 64))$$), 'GR102 no hint',
  'a live proposal on a fixture grant: GR102');
reset role;
update grant_opportunities set data_origin = 'live' where id = (select a.opportunity_id from grant_applications a where a.id = (select al from fx));
select set_config('app.grants_seed', 'off', true);
-- the package the storing tests below take, as grant_export_create writes it once the release checks pass (the database owner here)
with made as (
  insert into grant_exports (client_id, workspace_id, proposal_id, purpose, format, manifest, manifest_hash, content_hash, data_origin, created_by)
  select p.client_id, p.workspace_id, p.id, 'client_package', 'zip', pg_temp.package(), encode(sha256(convert_to(private.grant_json_canonical(pg_temp.package()), 'UTF8')), 'hex'),
         repeat('e', 64), 'live', '11111111-1111-1111-1111-111111111111'
  from grant_proposals p where p.id = (select pl from fx)
  returning id)
insert into ids select 'package', id from made;
update grant_applications set stage = 'drafting' where id = (select al from fx);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.refusal($$select grant_export_create((select pl from fx), pg_temp.package(), repeat('e', 64))$$), '22023 stage',
  'a client package only at internal review');
reset role;
update grant_applications set stage = 'internal_review' where id = (select al from fx);
select throws_ok($$insert into grant_exports (client_id, workspace_id, proposal_id, purpose, format, manifest, manifest_hash, content_hash, data_origin)
                   select client_id, workspace_id, id, 'client_package', 'zip', '{}', repeat('a', 64), repeat('b', 64), 'fixture' from grant_proposals where id = (select pf from fx)$$,
  '23514', null, 'the table refuses a test-data client package, the database owner too');
-- Task 28 fix round 1 (I1, eval W8): a package whose proposal stopped being live is neither sealed nor stored, the proposal restored after
update grant_proposals set data_origin = 'simulated' where id = (select pl from fx);
set local role service_role;
select is(pg_temp.refusal($$select grant_export_store_begin((select id from ids where name = 'package'), repeat('e', 64), 100, '\x01', 'v1')$$), 'GR102 no hint',
  'a package whose proposal is no longer live is not sealed: GR102');
select is(pg_temp.refusal($$select grant_export_store((select id from ids where name = 'package'), 0)$$), 'GR102 no hint',
  'a package whose proposal is no longer live is not stored: GR102');
reset role;
update grant_proposals set data_origin = 'live' where id = (select pl from fx);

-- ---------------------------------------------------------------- who reads (the five-role read test)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*) from grant_exports), 7::bigint, 'an owner reads every export');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from grant_exports), 7::bigint, 'staff on the workspace read its exports');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_exports), 0::bigint, 'staff on another workspace of the client read none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_exports), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_exports), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*) from grant_exports), 0::bigint, 'a session in no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_exports$$, '42501', null, 'anonymous reads none');
reset role;

-- ---------------------------------------------------------------- a download is audited, by those who reach it only

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_export_downloaded((select id from ids where name = 'draft'))$$, 'staff on the workspace log a download');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_export_downloaded((select id from ids where name = 'draft'))$$, '42501', null, 'staff on another workspace cannot');
reset role;
select is((select array_agg(a.actor_user_id::text) from audit_log a where a.action = 'grant_export.download' and a.object_id = (select id from ids where name = 'draft')::text),
  array['44444444-4444-4444-4444-444444444444'], 'one download row, by the one who downloaded');

-- ---------------------------------------------------------------- storing the client package (C-2)

set local role service_role;
select is(pg_temp.refusal($$select grant_export_store_begin((select id from ids where name = 'draft'), repeat('d', 64), 100, '\x01', 'v1')$$), '22023 no hint',
  'an internal draft is never stored');
select is(pg_temp.refusal($$select grant_export_store_begin((select id from ids where name = 'package'), repeat('f', 64), 100, '\x01', 'v1')$$), '22023 hash',
  'bytes whose hash is not the package''s are refused');
select lives_ok($$insert into ids select 'vault', b.id from grant_export_store_begin((select id from ids where name = 'package'), repeat('e', 64), 100, '\x01', 'v1') b$$,
  'the package''s vault row is begun');
reset role;
select is((select e.begun_vault_document_id from grant_exports e where e.id = (select id from ids where name = 'package')), (select id from ids where name = 'vault'),
  'fix round 1 (M3): the export records the vault row begun for it');
-- another pending ZIP of the same company, linked nowhere, that was not begun for this export
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, (select kx from fx), 'grant_evidence', 'grant-package-9.zip', 'application/zip', 100, 'pending', 'staff', id || '/' || gen_random_uuid()
  from clients where name = 'F';
insert into ids select 'stray', max(id) from vault_documents where file_name = 'grant-package-9.zip';
set local role service_role;
select is(pg_temp.refusal($$select grant_export_store((select id from ids where name = 'package'), (select id from ids where name = 'stray'))$$), '22023 no hint',
  'fix round 1 (M3): a pending ZIP not begun for this export is refused');
reset role;
select is((select array[d.class, d.mime, d.status, d.file_name, (d.company_id = (select kx from fx))::text, (s.wrapped_key = '\x01')::text]
           from vault_documents d join private.vault_secrets s on s.document_id = d.id where d.id = (select id from ids where name = 'vault')),
  array['grant_evidence', 'application/zip', 'pending', 'grant-package-1.zip', 'true', 'true'],
  'a pending ZIP of the workspace''s company (R1), with its wrapped key');
set local role service_role;
select lives_ok($$insert into ids select 'stored', grant_export_store((select id from ids where name = 'package'), (select id from ids where name = 'vault'))$$,
  'grant_export_store links it');
reset role;
select is((select array[g.kind, g.text_status, (g.workspace_id = (select wx from fx))::text, (g.company_id = (select kx from fx))::text, d.status]
           from grant_documents g join vault_documents d on d.id = g.vault_document_id where g.id = (select id from ids where name = 'stored')),
  array['platform_export', 'no_text', 'true', 'true', 'stored'], 'a grant document of kind platform_export, no_text, the company''s, its file stored');
select is((select e.grant_document_id from grant_exports e where e.id = (select id from ids where name = 'package')), (select id from ids where name = 'stored'),
  'the export points to its stored copy');
select is((select count(*) from grant_jobs j where j.kind = 'extract_document' and j.payload ->> 'grant_document_id' = (select id from ids where name = 'stored')::text),
  0::bigint, 'the upload finish queued no extraction');
set local role service_role;
select is(pg_temp.refusal($$select grant_export_store((select id from ids where name = 'package'), (select id from ids where name = 'vault'))$$), '22023 no hint',
  'a package is stored once');
select is(pg_temp.refusal($$select grant_export_store_begin((select id from ids where name = 'package'), repeat('e', 64), 100, '\x01', 'v1')$$), '22023 no hint',
  'and never begun again');
reset role;

-- fix round 1 (M2): a stored package that fails its hash check at download is recorded (service role, through the download route)
select is(array[has_function_privilege('service_role', 'public.grant_export_tamper_detected(bigint, bigint, uuid)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_export_tamper_detected(bigint, bigint, uuid)', 'execute'),
                has_function_privilege('anon', 'public.grant_export_tamper_detected(bigint, bigint, uuid)', 'execute')],
  array[true, false, false], 'only the service role records a failed check');
set local role service_role;
select is(pg_temp.refusal($$select grant_export_tamper_detected((select id from clients where name = 'G'), (select id from ids where name = 'package'), '11111111-1111-1111-1111-111111111111')$$),
  '42501 no hint', 'not for another client''s export');
select is(pg_temp.refusal($$select grant_export_tamper_detected((select id from clients where name = 'F'), (select id from ids where name = 'draft'), '44444444-4444-4444-4444-444444444444')$$),
  '22023 no hint', 'nor for a draft (a draft is rebuilt, never stored)');
select lives_ok($$select grant_export_tamper_detected((select id from clients where name = 'F'), (select id from ids where name = 'package'), '11111111-1111-1111-1111-111111111111')$$,
  'a stored package''s failed check is recorded');
reset role;
select is((select array[count(*)::text, min(a.actor_user_id::text)] from audit_log a where a.action = 'grant_export.tamper_detected'
           and a.object_type = 'grant_export' and a.object_id = (select id from ids where name = 'package')::text),
  array['1', '11111111-1111-1111-1111-111111111111'], 'one audit row, naming who found it');

-- ---------------------------------------------------------------- never read for facts (the trigger, rulings T1-a)

insert into grant_settings (agency_id, unscanned_policy) select agency_id, 'allow' from clients where name = 'F';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_retry((select id from ids where name = 'stored'))$$, '22023', 'A package made here is never read for facts.',
  'Try again on the stored package: refused by the trigger');
reset role;
update grant_settings set unscanned_policy = 'ask';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_read_unscanned((select id from ids where name = 'stored'))$$, '22023', 'A package made here is never read for facts.',
  'Read it anyway on it: refused by the trigger');
reset role;
select throws_ok($$update grant_documents set text_status = 'pending' where id = (select id from ids where name = 'stored')$$, '22023',
  'A package made here is never read for facts.', 'no text status change, the database owner''s included');
select is((select count(*) from grant_jobs j where j.kind = 'extract_document' and j.payload ->> 'grant_document_id' = (select id from ids where name = 'stored')::text),
  0::bigint, 'no extraction was queued for it');

-- a person never makes a "package made here" (T1-a)
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_begin((select wx from fx), 'platform_export', 'application/pdf', 2048, '\x01', 'v1')$$, '42501',
  'Only the platform stores a package made here.', 'an upload of kind platform_export is refused');
reset role;
select is((select count(*) from vault_documents d where d.mime = 'application/pdf'), 0::bigint, 'and leaves no vault row behind');
-- an uploaded PDF of the workspace's company (as the database owner), for the direct writes below
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, (select kx from fx), 'grant_evidence', 'grant-evidence-1.pdf', 'application/pdf', 10, 'stored', 'staff', id || '/' || gen_random_uuid()
  from clients where name = 'F';
insert into ids select 'plain', g from (select max(id) as g from vault_documents where mime = 'application/pdf') x;
select throws_ok($$insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, text_status)
                   select client_id, company_id, (select wx from fx), id, 'platform_export', 'no_text' from vault_documents where id = (select id from ids where name = 'plain')$$,
  '42501', 'Only the platform stores a package made here.', 'nor a direct insert, the database owner''s included');
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select client_id, company_id, (select wx from fx), id, 'business_plan' from vault_documents where id = (select id from ids where name = 'plain');
select throws_ok($$update grant_documents set kind = 'platform_export' where vault_document_id = (select id from ids where name = 'plain')$$, '22023',
  'A package made here is never read for facts.', 'an uploaded document never becomes one');
select throws_ok($$update grant_documents set kind = 'other' where id = (select id from ids where name = 'stored')$$, '22023',
  'A package made here is never read for facts.', 'and the package never stops being one');
select throws_ok($$insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
                   select id, 'contract', 'contract-1.zip', 'application/zip', 10, 'pending', 'staff', id || '/' || gen_random_uuid() from clients where name = 'F'$$,
  '23514', null, 'the vault takes a ZIP as grant evidence only');

select * from finish();
rollback;
