begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_briefs.test.sql. Rolled back with the file.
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

-- Phase 3 Task 37 fix round 1 (task-37-review.md I-3, M-1; ruling T37-c): a brief waiting at strategy_approval is built again from there,
-- in one transaction, when it is out of date or was approved as Investigate further. grant_brief_request moves the application back to
-- strategy_in_progress itself, after every guard passed, so a refused request leaves the stage where it was. A ready brief waiting for its
-- decision, and one approved as Proceed or Decline, are not built again from there (22023).
-- Fixtures (superuser; rolled back): agency A with AS (staff, on W1 of the funding client FA). Four live grants: g-inv (research approved by A;
-- W1's application approved as Investigate), g-rdy (a ready, submitted brief), g-stl (a stale brief, research not approved), g-pro (approved as
-- Proceed). Every application is at strategy_approval, NEEDS VERIFICATION.
-- Task 42a (Gate 3C I-3): two more grants with a stale brief, g-nul (no eligibility decision yet) and g-inl (INELIGIBLE). The request goes
-- through private.grant_strategy_guard, so it refuses exactly when the move into strategy work would.

insert into auth.users (id) values ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role) select id, '55555555-5555-5555-5555-555555555555', 'staff' from agencies;
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients;
insert into companies (client_id, name) select id, 'K1' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '55555555-5555-5555-5555-555555555555' from grant_workspaces;

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.app(p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id where o.source_id = p_grant $$;
create function pg_temp.stage(p_grant text) returns text language sql security definer as $$
  select stage from public.grant_applications where id = pg_temp.app(p_grant) $$;

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  select 'grants_gov', g, 'live', 'https://api.grants.gov', 'Grant ' || g, 'https://grants.gov/search-results-detail/' || g, 'posted', 'h-' || g
  from unnest(array['g-inv', 'g-rdy', 'g-stl', 'g-pro', 'g-nul', 'g-inl']) g;
insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  select id, 1, 'ready', repeat('a', 64), '{}', 'live' from grant_opportunities where source_id = 'g-inv';
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
  select a.id, p.id, repeat('a', 64), true, now(), now() from agencies a, grant_funder_profiles p;
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'strategy_approval', 'needs_verification' from grant_workspaces w, grant_opportunities o;
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap, recommendation,
                                   stale_reason, approved_at, submitted_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, v.status, repeat('b', 64), now(), 'proceed', v.rec, v.reason,
         case when v.status = 'approved' then now() end, now()
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
  join (values ('g-inv', 'approved', 'investigate', null), ('g-rdy', 'ready', null, null), ('g-stl', 'stale', null, 'The funder research changed.'),
               ('g-pro', 'approved', 'proceed', null), ('g-nul', 'stale', null, 'The funder research changed.'),
               ('g-inl', 'stale', null, 'The funder research changed.')) v (g, status, rec, reason) on v.g = o.source_id;
update grant_applications set eligibility_decision = null where id = pg_temp.app('g-nul');
update grant_applications set eligibility_decision = 'ineligible' where id = pg_temp.app('g-inl');

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select ok(grant_brief_request(pg_temp.app('g-inv')) > 0, 'a brief approved as Investigate further is built again from strategy_approval');
select throws_ok($$select grant_brief_request(pg_temp.app('g-rdy'))$$, '22023', null, 'a ready brief waiting for its decision is not built again from there');
select throws_ok($$select grant_brief_request(pg_temp.app('g-pro'))$$, '22023', null, 'nor one approved as Proceed');
select throws_ok($$select grant_brief_request(pg_temp.app('g-stl'))$$, 'GR050', null,
  'an out-of-date brief is built again only on approved research (GR050)');
-- Task 42a (I-3): the request and the move into strategy work refuse alike, through the one guard
select throws_ok($$select grant_brief_request(pg_temp.app('g-nul'))$$, '22023', 'Check eligibility before starting strategy work.',
  'a request with no eligibility decision yet is refused as the move into strategy work refuses it');
select throws_ok($$select grant_application_stage_move(pg_temp.app('g-nul'), 'strategy_in_progress', null)$$, '22023',
  'Check eligibility before starting strategy work.', '... the move itself');
select throws_ok($$select grant_brief_request(pg_temp.app('g-inl'))$$, 'GR034', 'This customer is not eligible for this grant, so strategy work cannot start.',
  'an INELIGIBLE request is refused as the move refuses it');
select throws_ok($$select grant_application_stage_move(pg_temp.app('g-inl'), 'strategy_in_progress', null)$$, 'GR034',
  'This customer is not eligible for this grant, so strategy work cannot start.', '... the move itself');
reset role;
select is(pg_temp.stage('g-inv'), 'strategy_in_progress', 'the application rebuilding is back in strategy work');
select is((select count(*)::int from grant_application_events e where e.application_id = pg_temp.app('g-inv') and e.from_stage = 'strategy_approval'
             and e.to_stage = 'strategy_in_progress' and e.actor = '55555555-5555-5555-5555-555555555555'), 1, 'the move back is in its history, by the person');
select is((select count(*)::int from grant_strategy_briefs where application_id = pg_temp.app('g-inv') and status = 'building'), 1, 'a new version is building');
select is(pg_temp.stage('g-rdy'), 'strategy_approval', 'a refused request leaves the stage where it was (22023)');
select is(pg_temp.stage('g-stl'), 'strategy_approval', 'a refused request leaves the stage where it was (GR050)');
select is(array[pg_temp.stage('g-nul'), pg_temp.stage('g-inl')], array['strategy_approval', 'strategy_approval'],
  'a request the guard refuses leaves the stage where it was');
select is((select count(*)::int from grant_strategy_briefs where status = 'building'), 1, 'no other request made a brief');

select * from finish();
rollback;
