begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_research_runs.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(10);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 23 (spec §6.7): a research run stopped at the monthly AI limit tells the paying client account's owners and admins, once a
-- grant, with the reserve figure when the job gives one. Fixtures (superuser; rolled back): agency A has AO (owner), AA (admin) and AS (staff,
-- assigned to the funding client FA); grant rn-pub is public.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('22222222-2222-2222-2222-222222222222', 'admin'),
                     ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'rn-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'Rural Water Pilot', 'official_url', 'https://grants.gov/search-results-detail/rn-pub',
  'source_status', 'posted'));

create function pg_temp.run(p_outcome text, p_extra jsonb) returns bigint language sql as $$
  select public.grant_research_run_add(jsonb_build_object('client_id', (select id from public.clients where name = 'FA'), 'workflow', 'source_extract',
    'step', 'extract', 'prompt_version', 'extract-2', 'opportunity_id', (select id from public.grant_opportunities where source_id = 'rn-pub'),
    'cost_microcents', 0, 'outcome', p_outcome, 'error_code', case when p_outcome = 'cap_reached' then 'cap_reached' end) || p_extra);
$$;
create function pg_temp.notices() returns table (user_id uuid, text text, link text, repeats int) language sql as $$
  select n.user_id, n.text, n.link, n.repeats from public.notifications n
  where n.client_id = (select id from public.clients where name = 'FA') and n.engine_key like 'grant_research:%' order by n.user_id;
$$;

set local role service_role;
select ok(pg_temp.run('ok', '{"model": "claude-opus-5-5"}'::jsonb) > 0, 'a run that made its call is stored');
reset role;
select is((select count(*)::int from pg_temp.notices()), 0, 'and tells no one');

set local role service_role;
select ok(pg_temp.run('cap_reached', '{"reserve_microcents": 150000000}'::jsonb) > 0, 'a run stopped at the limit is stored');
reset role;
select is((select array_agg(user_id::text order by user_id) from pg_temp.notices()),
  array['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'], 'its owners and admins are told, the staff member is not');
select is((select distinct text from pg_temp.notices()),
  'Research on Rural Water Pilot paused: its next step may use up to $1.50 of AI, which would pass this client account''s monthly AI limit. Raise the limit, then start the research again.',
  'with the grant and the reserve figure');
select is((select distinct link from pg_temp.notices()), '/clients/' || (select id from clients where name = 'FA') || '/settings/connections', 'and the limit setting as the link');

-- Task 23 fix round 1 (T23-a): one notice a grant a day (the client's day), however many sections stop
set local role service_role;
select pg_temp.run('cap_reached', '{}'::jsonb);
reset role;
select is((select array_agg(repeats) from pg_temp.notices()), array[1, 1], 'a second stop on the grant the same day sends no second notice');
select alike((select distinct text from pg_temp.notices()), '%up to $1.50 of AI%', 'and leaves the first one as it was');

update notifications set last_at = now() - interval '1 day' where engine_key like 'grant_research:%';
set local role service_role;
select pg_temp.run('cap_reached', '{}'::jsonb);
reset role;
select is((select array_agg(repeats) from pg_temp.notices()), array[2, 2], 'a stop on a later day updates the same notice');
select is((select distinct text from pg_temp.notices()),
  'Research on Rural Water Pilot paused: this client account has reached its monthly AI limit. Raise the limit, then start the research again.',
  'with no reserve figure, the limit''s own words');

select * from finish();
rollback;
