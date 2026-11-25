begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(8);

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

-- Phase 5 bridge B5 (docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md, B5-a to B5-c): the days of finding and strategy, of
-- writing and of our own review, and the review rounds before the first release, from recorded rows only. Fixtures (superuser; rolled back): O owner
-- and S1 staff of one agency; client F in UTC; live grants g1 to g5 and the fixture grant gt; every stage entry at a hand time. b1: released 18 days
-- ago (2 rounds finished before it, one that failed), then sent back and released again 5 days ago (one more round). b2: released 11 days ago after 1
-- round. b3: being written. b4: on the outside track. b5: a customer of another workspace, led by S1, released 3 days ago after 3 rounds. t1: test data.

insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select id, v.u::uuid, v.r from agencies, (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, timezone) select id, 'F', 'funding', 'UTC' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, n from clients, (values ('Xylo Farms'), ('Yarrow Mills')) v (n);
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, '44444444-4444-4444-4444-444444444444' from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'Yarrow Mills';
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  select 'grants_gov', g, case when g = 'gt' then 'fixture' else 'live' end, case when g = 'gt' then 'TEST DATA: ' else '' end || 'Rural grant ' || g,
         'https://grants.gov/search-results-detail/' || g, 'posted', 'h-' || g
  from unnest(array['g1', 'g2', 'g3', 'g4', 'g5', 'gt']) g;
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, prep_track, lead_user_id)
  select w.client_id, w.id, o.id, case o.source_id when 'g3' then 'drafting' else 'client_review' end, case o.source_id when 'g4' then 'outside' end,
         case o.source_id when 'g5' then '44444444-4444-4444-4444-444444444444'::uuid end
  from grant_opportunities o join companies k on k.name = case when o.source_id = 'g5' then 'Yarrow Mills' else 'Xylo Farms' end
  join grant_workspaces w on w.company_id = k.id;
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', case o.data_origin when 'fixture' then 'fixture' else 'phase3' end, o.data_origin, '{}', '{}',
         repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id where o.source_id <> 'g4';
select set_config('app.grants_seed', 'off', true);
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
  select i.client_id, i.workspace_id, i.application_id, i.id, i.data_origin from grant_writer_inputs i;
create function pg_temp.app(p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id where o.source_id = p_grant $$;
insert into grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note, at)
  select a.client_id, a.workspace_id, a.id, null, null, v.s, null, now() - make_interval(days => v.ago)
  from (values ('g1', 'eligibility_review', 40), ('g1', 'strategy_approval', 33), ('g1', 'drafting', 30), ('g1', 'internal_review', 20), ('g1', 'client_review', 18),
               ('g1', 'drafting', 10), ('g1', 'internal_review', 6), ('g1', 'client_review', 5),
               ('g2', 'eligibility_review', 20), ('g2', 'drafting', 15), ('g2', 'internal_review', 12), ('g2', 'client_review', 11),
               ('g3', 'eligibility_review', 9), ('g3', 'drafting', 8),
               ('g4', 'eligibility_review', 7), ('g4', 'drafting', 4), ('g4', 'client_review', 2),
               ('g5', 'eligibility_review', 8), ('g5', 'drafting', 6), ('g5', 'internal_review', 4), ('g5', 'client_review', 3),
               ('gt', 'eligibility_review', 99), ('gt', 'drafting', 50), ('gt', 'internal_review', 2), ('gt', 'client_review', 1)) v (g, s, ago)
  join grant_applications a on a.id = pg_temp.app(v.g);
insert into grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope, status, done_at, open_critical_major, error)
  select p.client_id, p.workspace_id, p.id, v.n, p.input_id, '{1}', repeat('b', 64), 'full_drafting', v.status,
         case when v.status = 'done' then now() - make_interval(days => v.ago) end, case when v.status = 'done' then 0 end, case when v.status = 'failed' then 'job_failed' end
  from (values ('g1', 1, 'done', 25), ('g1', 2, 'failed', 22), ('g1', 3, 'done', 19), ('g1', 4, 'done', 6), ('g2', 1, 'done', 13), ('g3', 1, 'done', 1),
               ('g5', 1, 'done', 6), ('g5', 2, 'done', 5), ('g5', 3, 'done', 4), ('gt', 1, 'done', 2)) v (g, n, status, ago)
  join grant_proposals p on p.application_id = pg_temp.app(v.g);

create function pg_temp.an(p_from date default null, p_to date default null, p_lead uuid default null) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "11111111-1111-1111-1111-111111111111", "aal": "aal2"}', true);
  return public.grant_ops_analytics((select id from public.clients where name = 'F'), p_from, p_to, p_lead);
end $$;
create function pg_temp.days(j jsonb, p_from text, p_to text) returns jsonb language sql immutable as $$
  select b -> 'days' from jsonb_array_elements(j -> 'throughput' -> 'between') b where b ->> 'from' = p_from and b ->> 'to' = p_to $$;
grant execute on function pg_temp.an(date, date, uuid), pg_temp.days(jsonb, text, text) to authenticated;

set local role authenticated;
create temp table r as select pg_temp.an() as j;
select is((select array_agg((b ->> 'from') || '>' || (b ->> 'to') order by n) from r, jsonb_array_elements(j -> 'throughput' -> 'between') with ordinality x (b, n)),
  array['eligibility_review>drafting', 'drafting>internal_review', 'internal_review>client_review', 'drafting>submitted', 'client_review>ready_to_submit',
        'submitted>awarded', 'submitted>declined'], 'the pairs, in the order of the work');
select is((select pg_temp.days(j, 'eligibility_review', 'drafting') from r), '[1, 2, 3, 5, 10]'::jsonb,
  'finding and strategy: each application''s first entries (b3 1, b5 2, the outside b4 3, b2 5, b1 10); test data never counts');
select is((select pg_temp.days(j, 'drafting', 'internal_review') from r), '[2, 3, 10]'::jsonb,
  'writing: from the first drafting to the first internal review; the outside track never had one (B5-c), b1''s second pass counts no second time');
select is((select pg_temp.days(j, 'internal_review', 'client_review') from r), '[1, 1, 2]'::jsonb, 'our own review, the same way');
select is((select j -> 'throughput' -> 'review_rounds' from r), '[1, 2, 3]'::jsonb,
  'the rounds finished before the first release: b2 1, b1 2 (the failed one and the one after its release left out), b5 3; none for b3, b4 or test data');
select is((select j -> 'excluded_test_rows' from r), '1'::jsonb, 'the test-data application is left out, and counted');
select is((select jsonb_build_array(pg_temp.days(j, 'internal_review', 'client_review'), j -> 'throughput' -> 'review_rounds')
           from (select pg_temp.an(current_date - 12, current_date) as j) p), '[[1, 1], [1, 3]]'::jsonb,
  'the period: the applications first released in it (b1''s first release is before)');
select is((select jsonb_build_array(pg_temp.days(j, 'eligibility_review', 'drafting'), j -> 'throughput' -> 'review_rounds')
           from (select pg_temp.an(null, null, '44444444-4444-4444-4444-444444444444') as j) p), '[[2], [3]]'::jsonb, 'the lead filter: only the application S1 leads');
reset role;

select * from finish();
rollback;
