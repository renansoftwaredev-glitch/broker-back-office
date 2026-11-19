begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(49);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 1 (spec §5.5, §7.4): the closed lists that gain values, and grant_writing_runs. Fixtures (superuser; rolled
-- back): agency 1 with O owner, A admin, S1 and S2 staff assigned to client F (funding), U staff not assigned; companies X and Y of F,
-- workspace Wx (S1) and Wy (S2); a linked document of X; an application in each workspace (Ax, Ay). Agency 2: O2 owner of client G, company Z, workspace Wz. P: signed in with a live
-- session, member of no agency (the nearest a partner comes: partners sign in to the partner portal, never as agency members).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'F';
insert into companies (client_id, name)
  select c.id, v.n from clients c join (values ('F', 'X'), ('F', 'Y'), ('G', 'Z')) v (c, n) on v.c = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('X', '44444444-4444-4444-4444-444444444444'), ('Y', '66666666-6666-6666-6666-666666666666')) v (n, u) on v.n = k.name;
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select client_id, id, 'business_document', 'business-plan-1.pdf', 'application/pdf', 1, 'stored', 'staff', client_id || '/' || gen_random_uuid()
  from companies where name = 'X';
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select w.client_id, w.company_id, w.id, d.id, 'other' from grant_workspaces w join vault_documents d on d.company_id = w.company_id;
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-lists-1', 'live', 'A grant', 'https://grants.gov/search-results-detail/1', 'posted', 'h1');
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w, grant_opportunities o where o.source_id = 'p4-lists-1';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select w.id from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'X') as wx,
       (select w.id from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'Z') as wz,
       (select a.id from grant_applications a join grant_workspaces w on w.id = a.workspace_id join companies k on k.id = w.company_id
        where k.name = 'X') as ax,
       (select a.id from grant_applications a join grant_workspaces w on w.id = a.workspace_id join companies k on k.id = w.company_id
        where k.name = 'Y') as ay,
       (select id from grant_documents) as doc;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- ---------------------------------------------------------------- grant_jobs.kind: every GrantJobKind, nothing else (T1-b: a union of what stands)

select ok((select array(select m[1] from regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') as m)
           from pg_constraint c where c.conrelid = 'public.grant_jobs'::regclass and c.conname = 'grant_jobs_kind_check')
          @> array['sync_grants_gov', 'sync_sam', 'fetch_detail', 'extract_document', 'expire_facts', 'recheck', 'fetch_official_document',
                   'extract_section', 'infer_profile', 'build_brief', 'sync_awards', 'sync_ca_portal'],
  'the check still holds every value of Phase 3''s Task 2 list');

select lives_ok($$insert into grant_jobs (kind) values ('sync_grants_gov')$$, 'sync_grants_gov');
select lives_ok($$insert into grant_jobs (kind) values ('sync_sam')$$, 'sync_sam');
select lives_ok($$insert into grant_jobs (kind) values ('fetch_detail')$$, 'fetch_detail');
select lives_ok($$insert into grant_jobs (kind) values ('extract_document')$$, 'extract_document');
select lives_ok($$insert into grant_jobs (kind) values ('expire_facts')$$, 'expire_facts');
select lives_ok($$insert into grant_jobs (kind) values ('recheck')$$, 'recheck');
select lives_ok($$insert into grant_jobs (kind) values ('fetch_official_document')$$, 'fetch_official_document');
select lives_ok($$insert into grant_jobs (kind) values ('extract_section')$$, 'extract_section');
select lives_ok($$insert into grant_jobs (kind) values ('infer_profile')$$, 'infer_profile');
select lives_ok($$insert into grant_jobs (kind) values ('build_brief')$$, 'build_brief');
select lives_ok($$insert into grant_jobs (kind) values ('sync_awards')$$, 'sync_awards');
select lives_ok($$insert into grant_jobs (kind) values ('sync_ca_portal')$$, 'sync_ca_portal');
select lives_ok($$insert into grant_jobs (kind) values ('write_outline')$$, 'write_outline');
select lives_ok($$insert into grant_jobs (kind) values ('write_section')$$, 'write_section');
select lives_ok($$insert into grant_jobs (kind) values ('build_budget')$$, 'build_budget');
select lives_ok($$insert into grant_jobs (kind) values ('review_proposal')$$, 'review_proposal');
select throws_ok($$insert into grant_jobs (kind) values ('write_everything')$$, '23514', null, 'an unknown job kind is refused');

-- ---------------------------------------------------------------- grant_documents.kind: every GRANT_DOC_KINDS value and platform_export

select lives_ok($$update grant_documents set kind = 'business_plan' where id = (select doc from fx)$$, 'business_plan');
select lives_ok($$update grant_documents set kind = 'financial_statement' where id = (select doc from fx)$$, 'financial_statement');
select lives_ok($$update grant_documents set kind = 'project_budget' where id = (select doc from fx)$$, 'project_budget');
select lives_ok($$update grant_documents set kind = 'registration' where id = (select doc from fx)$$, 'registration');
select lives_ok($$update grant_documents set kind = 'past_application' where id = (select doc from fx)$$, 'past_application');
select lives_ok($$update grant_documents set kind = 'award_notice' where id = (select doc from fx)$$, 'award_notice');
select lives_ok($$update grant_documents set kind = 'impact_report' where id = (select doc from fx)$$, 'impact_report');
select lives_ok($$update grant_documents set kind = 'support_letter' where id = (select doc from fx)$$, 'support_letter');
select lives_ok($$update grant_documents set kind = 'other' where id = (select doc from fx)$$, 'other');
-- Task 22: no row becomes a platform_export (grant_writer_export_never_read); only grant_export_store writes one (grants_p4_exports.test.sql)
select ok((select pg_get_constraintdef(c.oid) from pg_constraint c where c.conname = 'grant_documents_kind_check') like '%''platform_export''%', 'platform_export');
select throws_ok($$update grant_documents set kind = 'winning_application' where id = (select doc from fx)$$, '23514', null,
  'an unknown document kind is refused');

-- ---------------------------------------------------------------- grant_writing_run_add: the service role's only

select is(has_function_privilege('authenticated', 'public.grant_writing_run_add(jsonb)', 'execute')
          or has_function_privilege('anon', 'public.grant_writing_run_add(jsonb)', 'execute'), false,
  'neither authenticated nor anon may execute grant_writing_run_add');
set local role service_role;
select lives_ok($$insert into ids select 'run', grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', wx, 'application_id', ax,
    'workflow', 'section_write', 'prompt_version', 'write-1', 'model', 'claude-opus-5-5', 'input_tokens', 1200,
    'output_tokens', 800, 'cost_microcents', 2080000, 'outcome', 'ok', 'dropped', 2)) from fx$$, 'the service role adds a run');
reset role;
-- section_id has its key since Task 6 (grants_p4_plan.test.sql names a real section)
select is((select array[workflow, outcome, model, prompt_version, cost_microcents::text, dropped::text, application_id::text, (section_id is null)::text,
                        (proposal_id is null)::text, (error_code is null)::text]
           from grant_writing_runs where id = pg_temp.id('run')),
  array['section_write', 'ok', 'claude-opus-5-5', 'write-1', '2080000', '2', (select ax from fx)::text, 'true', 'true', 'true'],
  'the run keeps what it was given');
set local role service_role;
insert into ids select 'capped', grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', wx, 'workflow', 'plan',
  'outcome', 'cap_reached', 'error_code', 'cap_reached')) from fx;
reset role;
select is((select array[input_tokens, output_tokens, cost_microcents, dropped] from grant_writing_runs where id = pg_temp.id('capped')),
  array[0, 0, 0, 0]::bigint[], 'a run with no call (cap_reached) counts no tokens, cost or drops');
set local role service_role;
select throws_ok($$select grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', wx, 'workflow', 'plan', 'outcome', 'ok',
    'cost_micro', 5)) from fx$$, '22023', null, 'an unknown key is refused, so a misspelt cost is never lost');
select throws_ok($$select grant_writing_run_add('[]'::jsonb)$$, '22023', null, 'the run is a JSON object');
select throws_ok($$select grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', wx, 'workflow', 'research', 'outcome', 'ok')) from fx$$,
  '23514', null, 'an unknown workflow is refused');
select throws_ok($$select grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', wx, 'workflow', 'plan', 'outcome', 'scope_refused',
    'cost_microcents', -1)) from fx$$, '23514', null, 'a negative cost is refused');
select throws_ok($$select grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', wz, 'workflow', 'review', 'outcome', 'ok')) from fx$$,
  '23503', null, 'a workspace of another client account is refused');
select throws_ok($$select grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', wx, 'application_id', ay, 'workflow', 'plan',
    'outcome', 'ok')) from fx$$, '23503', null, 'an application of another workspace is refused');
reset role;

-- ---------------------------------------------------------------- who reads the runs: the owners and admins of the client's agency only

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*) from grant_writing_runs), 2::bigint, 'an owner of the client''s agency reads the runs');
select throws_ok($$select grant_writing_run_add(jsonb_build_object('client_id', f, 'workspace_id', wx, 'workflow', 'plan', 'outcome', 'ok')) from fx$$,
  '42501', null, 'not even an owner calls the writer');
select throws_ok($$insert into grant_writing_runs (client_id, workspace_id, workflow, outcome) select f, wx, 'plan', 'ok' from fx$$,
  '42501', null, 'members never write runs directly');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_writing_runs), 2::bigint, 'an admin reads them');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from grant_writing_runs), 0::bigint, 'staff on the run''s own workspace read none (cost and tokens)');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_writing_runs), 0::bigint, 'staff on another workspace of the same client account read none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_writing_runs), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_writing_runs), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*) from grant_writing_runs), 0::bigint, 'a session in no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_writing_runs$$, '42501', null, 'anonymous reads none');
reset role;

select * from finish();
rollback;
