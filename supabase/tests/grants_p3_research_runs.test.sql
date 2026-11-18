begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(27);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 21 (spec §4.5, §6.6, §6.7): the research cache (service role only, through two definers) and the research runs (one row per
-- model call, read by owners and admins of the paying client). Fixtures (superuser; rolled back): agency A has AA (admin) and AS (staff,
-- assigned to FA's workspace) and the funding client FA; agency B has BA (admin) and the funding client FB. Grant rr-pub is public; rr-priv is
-- agency B's own staff-entered grant, which FA's admin must not see through a run that names it.
insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
insert into companies (client_id, name) select id, 'K-' || name from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, '55555555-5555-5555-5555-555555555555' from grant_workspaces w join clients c on c.id = w.client_id and c.name = 'FA';
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'rr-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A public grant', 'official_url', 'https://grants.gov/search-results-detail/rr-pub',
  'source_status', 'posted'));
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, review_state)
  select 'staff', 'rr-priv', id, 'live', 'https://example.gov', 'Agency B private grant', 'https://example.gov/rr-priv', 'open', 'x', 'pending'
  from agencies where name = 'agency-b';

insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w join clients c on c.id = w.client_id and c.name = 'FB' cross join grant_opportunities o where o.source_id = 'rr-pub';

-- ---------------------------------------------------------------- the writer (service role)
set local role service_role;

select throws_ok(
  $$select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workflow', 'strategy_brief',
      'step', 'brief', 'prompt_version', 'v1', 'cost_microcents', 0, 'outcome', 'ok'))$$,
  '23514', null, 'a strategy_brief run without a workspace is refused');
select throws_ok(
  $$select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'),
      'workspace_id', (select id from grant_workspaces limit 1), 'workflow', 'source_extract', 'step', 'extract', 'prompt_version', 'v1', 'cost_microcents', 0, 'outcome', 'ok'))$$,
  '23514', null, 'a source_extract run with a workspace is refused');
select throws_ok(
  $$select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workflow', 'support_check',
      'step', 'support', 'prompt_version', 'v1', 'cost_microcents', 0, 'outcome', 'maybe'))$$,
  '23514', null, 'an outcome of maybe is refused');
select throws_ok(
  $$select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workflow', 'guess_brief',
      'step', 'brief', 'prompt_version', 'v1', 'cost_microcents', 0, 'outcome', 'ok'))$$,
  '23514', null, 'an unknown workflow is refused');
select throws_ok(
  $$select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'),
      'workspace_id', (select w.id from grant_workspaces w join clients c on c.id = w.client_id where c.name = 'FB'),
      'workflow', 'strategy_brief', 'step', 'brief', 'prompt_version', 'v1', 'cost_microcents', 0, 'outcome', 'ok'))$$,
  '23503', null, 'a workspace of another client account is refused');

-- Task 21 fix round 1 (ruling T21-a)
select throws_ok(
  $$select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'),
      'workspace_id', (select w.id from grant_workspaces w join clients c on c.id = w.client_id where c.name = 'FA'),
      'application_id', (select a.id from grant_applications a join clients c on c.id = a.client_id where c.name = 'FB'),
      'workflow', 'strategy_brief', 'step', 'brief', 'prompt_version', 'v1', 'cost_microcents', 0, 'outcome', 'ok'))$$,
  '23503', null, 'a run cannot name an application of another workspace');
select throws_ok(
  $$select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workflow', 'support_check',
      'step', 'support', 'prompt_version', 'v1', 'outcome', 'ok'))$$,
  '22023', null, 'a run with no cost is refused, not recorded as free');
select throws_ok(
  $$select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workflow', 'support_check',
      'step', 'support', 'prompt_version', 'v1', 'cost_microcents', 'lots', 'outcome', 'ok'))$$,
  '22023', null, 'a run with a cost that is not a number is refused');
select throws_ok(
  $$select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workflow', 'profile_infer',
      'step', 'infer', 'prompt_version', 'v1', 'cost_microcents', 0, 'opportunity_id', (select id from grant_opportunities where source_id = 'rr-priv'),
      'outcome', 'ok'))$$,
  '22023', null, 'a run cannot name another agency''s private grant');

select ok(
  public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workflow', 'source_extract', 'step', 'extract',
      'prompt_version', 'v1', 'source_hash', 'abc', 'opportunity_id', (select id from grant_opportunities where source_id = 'rr-pub'), 'model', 'claude-opus-5-5',
      'input_tokens', 1200, 'output_tokens', 300, 'cost_microcents', 10800000, 'outcome', 'ok', 'dropped_unsupported', 2, 'dropped_unclear', 1)) > 0,
  'a public-step run is stored and its id returned');
select ok(
  public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'),
      'workspace_id', (select w.id from grant_workspaces w join clients c on c.id = w.client_id where c.name = 'FA'),
      'workflow', 'strategy_brief', 'step', 'brief', 'prompt_version', 'v1', 'model', 'claude-opus-5-5', 'cost_microcents', 5000000, 'outcome', 'ok')) > 0,
  'a strategy_brief run with a workspace is stored');
select is((select input_tokens + output_tokens from grant_research_runs where workflow = 'source_extract')::int, 1500, 'the tokens are stored as given');

-- ---------------------------------------------------------------- the cache (service role, through the definers)
select is(public.grant_research_cache_get('k1'), null, 'a miss returns null');
select lives_ok($$select public.grant_research_cache_put('k1', 'extract', '{"items": [1]}'::jsonb, null)$$, 'a public step output is stored');
select throws_ok($$select public.grant_research_cache_put('k2', 'brief', '{}'::jsonb, null)$$, '23514', null, 'a brief is never cached here (extract, support, infer only)');
select is(public.grant_research_cache_get('k1'), '{"items": [1]}'::jsonb, 'a stored key returns its output');
select lives_ok($$select public.grant_research_cache_put('k1', 'extract', '{"items": [2]}'::jsonb, null)$$, 'a second put of the same key is accepted');
select is(public.grant_research_cache_get('k1'), '{"items": [1]}'::jsonb, 'and keeps the first output');
reset role;
select is((select hits from grant_research_cache where cache_key = 'k1'), 2, 'hits counts the reads: one after the first, two after the second');

-- a run on agency B's private grant, for FA (superuser: the writer would accept it, only the reader must hide it)
insert into grant_research_runs (client_id, workflow, step, prompt_version, opportunity_id, outcome)
  select c.id, 'profile_infer', 'infer', 'v1', o.id, 'ok' from clients c, grant_opportunities o where c.name = 'FA' and o.source_id = 'rr-priv';

-- ---------------------------------------------------------------- who reads what
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is((select count(*)::int from grant_research_runs), 2, 'an admin of the paying agency reads its client''s runs, and not the one on another agency''s private grant');
select throws_ok($$select * from grant_research_cache$$, '42501', null, 'a member cannot read the cache');
select throws_ok($$insert into grant_research_cache (cache_key, step, output) values ('k3', 'extract', '{}')$$, '42501', null, 'a member cannot write the cache');
select throws_ok($$select public.grant_research_cache_get('k1')$$, '42501', null, 'a member cannot call the cache reader');
select throws_ok($$select public.grant_research_run_add('{}'::jsonb)$$, '42501', null, 'a member cannot call the run writer');

reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select is((select count(*)::int from grant_research_runs), 0, 'staff assigned to the workspace read no run (costs are the owners'' and admins'')');

reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*)::int from grant_research_runs), 0, 'an admin of another agency reads none');

reset role;
set local request.jwt.claims = '{}';
set local role anon;
select throws_ok($$select * from grant_research_runs$$, '42501', null, 'anonymous reads no run');

select * from finish();
rollback;
