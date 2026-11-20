begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_research_notice.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(7);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 35 fix round 1 (ruling T35-a, I-2): a strategy brief stopped at the monthly AI limit records its cap_reached run, and the
-- run's writer sends no "Research on <grant> paused" notice for it: grant_brief_fail tells the requester, owners and admins in the brief's
-- own words. A research run at the limit still tells the owners and admins. Fixtures (superuser; rolled back): agency A has AO (owner), AA
-- (admin) and AS (staff, assigned to the funding client FA and on its workspace W); grant bc-pub is public.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('22222222-2222-2222-2222-222222222222', 'admin'),
                     ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
insert into companies (client_id, name) select id, 'K1' from clients where name = 'FA';
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name = 'K1';
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'bc-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'Rural Business Pilot', 'official_url', 'https://grants.gov/search-results-detail/bc-pub',
  'source_status', 'posted'));

create function pg_temp.run(p_workflow text) returns bigint language sql as $$
  select public.grant_research_run_add(jsonb_build_object('client_id', (select id from public.clients where name = 'FA'), 'workflow', p_workflow,
    'step', case p_workflow when 'strategy_brief' then 'brief_0' else 'extract' end, 'prompt_version', 'brief-1',
    'workspace_id', case p_workflow when 'strategy_brief' then (select id from public.grant_workspaces) end,
    'opportunity_id', (select id from public.grant_opportunities where source_id = 'bc-pub'), 'cost_microcents', 0, 'outcome', 'cap_reached',
    'error_code', 'cap_reached', 'reserve_microcents', 230000000));
$$;
create function pg_temp.notices() returns table (user_id uuid) language sql as $$
  select n.user_id from public.notifications n
  where n.client_id = (select id from public.clients where name = 'FA') and n.engine_key like 'grant_research:%' order by n.user_id;
$$;

set local role service_role;
select ok(pg_temp.run('strategy_brief') > 0, 'a strategy brief''s run stopped at the limit is stored');
reset role;
select is((select array[workflow, outcome, error_code, coalesce(model, 'none'), cost_microcents::text] from grant_research_runs),
  array['strategy_brief', 'cap_reached', 'cap_reached', 'none', '0'], 'as a cap_reached run of the strategy brief, with no model and no cost');
select is((select count(*)::int from pg_temp.notices()), 0, 'and sends no research notice: grant_brief_fail tells the people in the brief''s words');

set local role service_role;
select ok(pg_temp.run('source_extract') > 0, 'a research run stopped at the limit is stored');
reset role;
select is((select array_agg(user_id::text order by user_id) from pg_temp.notices()),
  array['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'], 'and still tells the owners and admins, not the staff member');

select ok(has_function_privilege('service_role', 'public.grant_research_run_add(jsonb)', 'execute'), 'the service role still runs it');
select ok(not has_function_privilege('authenticated', 'public.grant_research_run_add(jsonb)', 'execute'), 'and no member does');

select * from finish();
rollback;
