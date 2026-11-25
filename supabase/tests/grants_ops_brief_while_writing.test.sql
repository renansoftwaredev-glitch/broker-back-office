begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_briefs.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(58);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 5 bridge B6 (docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md): a fact changed while the application is being
-- written. On the platform track a stale brief is built again, submitted and approved again at drafting and internal review without moving
-- the stage; every other check of grant_brief_request, grant_brief_submit and grant_brief_approve stays.
-- Fixtures (superuser; rolled back): agency A has AA (admin), AS (staff, on W1 of the funding client FA) and A2 (staff on W2 only); agency B has BA
-- (admin). One live grant per application of W1, each with research approved by A and the rules reviewed. Applications, all ELIGIBLE with a
-- check of the grant as it is: d-stl (drafting, stale brief), i-stl (internal review, stale), d-prc (drafting, approved as Proceed), d-rdy
-- (drafting, ready), d-inv (drafting, approved as Investigate further), c-stl (client review, stale), r-stl (ready to submit, stale), o-stl
-- (outside track at drafting, stale), d-inl (drafting, stale, INELIGIBLE), d-ver (drafting, stale, NEEDS VERIFICATION), d-cls (drafting, stale, its
-- grant closed), d-res (drafting, stale, research not approved) and d-chk (drafting, stale, a re-check waits).

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('88888888-8888-8888-8888-888888888888'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'), ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-a', '88888888-8888-8888-8888-888888888888', 'staff'), ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('55555555-5555-5555-5555-555555555555'), ('88888888-8888-8888-8888-888888888888')) v (u) on c.name = 'FA';
insert into companies (client_id, name) select c.id, v.k from clients c join (values ('K1'), ('K2')) v (k) on c.name = 'FA';
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name in ('K1', 'K2');
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('K1', '55555555-5555-5555-5555-555555555555'), ('K2', '88888888-8888-8888-8888-888888888888')) v (k, u) on v.k = k.name;

create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.app(p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id where o.source_id = p_grant $$;
create function pg_temp.stage(p_grant text) returns text language sql security definer as $$
  select stage from public.grant_applications where id = pg_temp.app(p_grant) $$;
create function pg_temp.events(p_grant text) returns int language sql security definer as $$
  select count(*)::int from public.grant_application_events where application_id = pg_temp.app(p_grant) $$;
-- the only brief of an application no test rebuilds
create function pg_temp.only(p_grant text) returns bigint language sql security definer as $$
  select id from public.grant_strategy_briefs where application_id = pg_temp.app(p_grant) $$;
-- the newest brief of an application, as "version:status"
create function pg_temp.newest(p_grant text) returns text language sql security definer as $$
  select version || ':' || status from public.grant_strategy_briefs where application_id = pg_temp.app(p_grant) order by version desc limit 1 $$;
create function pg_temp.notes(p_key text) returns text language sql security definer as $$
  select coalesce(string_agg(u.name, ', ' order by u.name), '')
  from public.notifications n
  join (values ('22222222-2222-2222-2222-222222222222', 'AA'), ('55555555-5555-5555-5555-555555555555', 'AS'),
               ('88888888-8888-8888-8888-888888888888', 'A2')) u (id, name) on u.id::uuid = n.user_id
  where n.engine_key like p_key || '%' $$;
create function pg_temp.so(p_grant text, p_step text) returns jsonb language sql as $$
  select jsonb_build_object('application_id', pg_temp.app(p_grant), 'step_key', p_step, 'kind', 'client_confirmed', 'person_name', 'Ines Rivera',
    'person_role', 'Owner of the business', 'note', 'Confirmed on a call with the owner.', 'points_acknowledged', '[]'::jsonb) $$;

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, detail_retrieved_at)
  select 'grants_gov', g, 'live', 'https://api.grants.gov', 'Grant ' || g, 'https://grants.gov/search-results-detail/' || g, 'posted', 'h-' || g, now()
  from unnest(array['d-stl', 'i-stl', 'd-prc', 'd-rdy', 'd-inv', 'c-stl', 'r-stl', 'o-stl', 'd-inl', 'd-ver', 'd-cls', 'd-res', 'd-chk']) g;
insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  select id, 1, 'ready', repeat('a', 64), '{}', 'live' from grant_opportunities;
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
  select a.id, p.id, repeat('a', 64), true, now(), now()
  from agencies a, grant_funder_profiles p join grant_opportunities o on o.id = p.opportunity_id where a.name = 'agency-a' and o.source_id <> 'd-res';
insert into grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash, sources_read, eligibility_text_resolved, outcome, reviewed_by,
                                       reviewed_at, approved_by, approved_at)
  select a.id, o.id, o.content_hash, jsonb_build_array(jsonb_build_object('url', o.official_url, 'retrieved_on', current_date::text)), true, 'complete',
         '22222222-2222-2222-2222-222222222222', now(), '22222222-2222-2222-2222-222222222222', now()
  from agencies a, grant_opportunities o where a.name = 'agency-a';
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, prep_track)
  select w.client_id, w.id, o.id,
         case left(o.source_id, 1) when 'i' then 'internal_review' when 'c' then 'client_review' when 'r' then 'ready_to_submit' else 'drafting' end,
         case when o.source_id = 'o-stl' then 'outside' end
  from grant_opportunities o cross join grant_workspaces w join companies k on k.id = w.company_id where k.name = 'K1';
-- each one checked: ELIGIBLE for the grant as it is now, then d-inl and d-ver as their decisions stand
insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, reasons, opportunity_status, readiness,
                                      requirement_review_id, opportunity_hash, facts_used, engine_version, trigger, checked_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 'eligible', '{}', 'open', 'on_track',
         (select r.id from grant_requirement_reviews r where r.opportunity_id = a.opportunity_id), o.content_hash, '[]', 'grants-eligibility-1', 'manual', now()
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id;
update grant_applications a set latest_check_id = k.id, eligibility_decision = 'eligible' from grant_eligibility_checks k where k.application_id = a.id;
update grant_applications set eligibility_decision = 'ineligible' where id = pg_temp.app('d-inl');
update grant_applications set eligibility_decision = 'needs_verification' where id = pg_temp.app('d-ver');
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_proposed,
                                   recommendation_cap, recommendation, stale_reason, approved_by, approved_at, submitted_by, submitted_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, v.status, repeat('b', 64), now() - interval '1 day', 'proceed', 'proceed', v.rec,
         case when v.status = 'stale' then 'A fact was edited.' end, '22222222-2222-2222-2222-222222222222', now() - interval '1 day',
         '55555555-5555-5555-5555-555555555555', now() - interval '1 day'
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
  cross join lateral (select case o.source_id when 'd-prc' then 'approved' when 'd-inv' then 'approved' when 'd-rdy' then 'ready' else 'stale' end as status,
                             case o.source_id when 'd-inv' then 'investigate' when 'd-rdy' then null else 'proceed' end as rec) v;
update grant_strategy_briefs set approved_by = null, approved_at = null, submitted_by = null, submitted_at = null where application_id = pg_temp.app('d-rdy');
update grant_opportunities set source_status = 'closed' where source_id = 'd-cls';
delete from grant_jobs;
insert into grant_jobs (kind, payload, client_id, dedupe_key, run_after)
  select 'recheck', jsonb_build_object('application_id', id, 'trigger', 'facts_changed'), client_id, 'recheck:application:' || id, now()
  from grant_applications where id = pg_temp.app('d-chk');
select is(pg_temp.newest('d-prc') || ' ' || pg_temp.newest('d-inv') || ' ' || pg_temp.newest('d-stl') || ' ' || pg_temp.newest('d-rdy'),
  '1:approved 1:approved 1:stale 1:ready', 'the briefs stand as the fixtures say');

-- ---------------------------------------------------------------- asking for the brief again (B6-a)

set local role authenticated;
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select throws_ok($$select grant_brief_request(pg_temp.app('d-stl'))$$, '42501', null, 'staff of another workspace of the client cannot ask');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_brief_request(pg_temp.app('d-stl'))$$, '42501', null, 'nor an admin of another agency');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$insert into ids select 'stl2', grant_brief_request(pg_temp.app('d-stl'))$$, 'a stale brief is asked for again at drafting');
select lives_ok($$insert into ids select 'i2', grant_brief_request(pg_temp.app('i-stl'))$$, 'and at internal review');
select lives_ok($$insert into ids select 'inv2', grant_brief_request(pg_temp.app('d-inv'))$$,
  'one approved as Investigate further while the application is written is asked for again too (no dead end)');
select lives_ok($$insert into ids select 'ver2', grant_brief_request(pg_temp.app('d-ver'))$$,
  'a NEEDS VERIFICATION application may ask, as at strategy approval (the approval is what asks for ELIGIBLE)');
select is(grant_brief_request(pg_temp.app('d-stl')), pg_temp.id('stl2'), 'asked for again while it builds, the same brief comes back');
select throws_ok($$select grant_brief_request(pg_temp.app('d-prc'))$$, '22023', null, 'a brief in force is not built again while the application is written');
select throws_ok($$select grant_brief_request(pg_temp.app('d-rdy'))$$, '22023', null, 'nor one that waits for its approval');
select throws_ok($$select grant_brief_request(pg_temp.app('c-stl'))$$, '22023', null, 'from client review on, a stale brief is not built again (B6-d)');
select throws_ok($$select grant_brief_request(pg_temp.app('r-stl'))$$, '22023', null, 'nor at ready to submit');
select throws_ok($$select grant_brief_request(pg_temp.app('o-stl'))$$, '22023', null, 'nor on the outside track');
select throws_ok($$select grant_brief_request(pg_temp.app('d-inl'))$$, 'GR034', null, 'an INELIGIBLE customer''s brief is refused, as before');
select throws_ok($$select grant_brief_request(pg_temp.app('d-cls'))$$, 'GR006', null, 'and a closed grant''s');
select throws_ok($$select grant_brief_request(pg_temp.app('d-res'))$$, 'GR050', null, 'and one whose research is not approved');
select throws_ok($$select grant_brief_request(pg_temp.app('d-chk'))$$, 'GR058', null, 'and one whose re-check waits');
reset role;
select is(pg_temp.stage('d-stl') || ' ' || pg_temp.stage('i-stl') || ' ' || pg_temp.stage('d-inv'), 'drafting internal_review drafting', 'no stage moves');
select is(pg_temp.events('d-stl') + pg_temp.events('i-stl') + pg_temp.events('d-inv'), 0, 'and no move is written to the history');
select is(pg_temp.newest('d-stl') || ' ' || pg_temp.newest('i-stl'), '2:building 2:building', 'the next version is building');
select is((select count(*)::int from grant_jobs where kind = 'build_brief' and (payload ->> 'brief_id')::bigint = pg_temp.id('stl2')), 1, 'with its job queued');
select is((select after ->> 'moved_back' from audit_log where action = 'grant_brief.request' and object_id = pg_temp.id('stl2')::text), 'false',
  'audited, with no move back');
update grant_workspaces set status = 'archived' where id = (select workspace_id from grant_applications where id = pg_temp.app('d-chk'));
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_brief_request(pg_temp.app('d-res'))$$, '22023', 'This grant workspace is archived.', 'an archived workspace asks for nothing');
reset role;
update grant_workspaces set status = 'active' where id = (select workspace_id from grant_applications where id = pg_temp.app('d-chk'));

-- ---------------------------------------------------------------- the new brief, submitted and approved where the application stands (B6-a)

-- the worker's save, as it leaves a brief: ready, the stale one superseded
create function pg_temp.built(p_brief bigint) returns void language plpgsql security definer as $$
begin
  update public.grant_strategy_briefs set status = 'ready', inputs_hash = repeat('c', 64), built_at = now(), recommendation_proposed = 'proceed',
    recommendation_cap = 'proceed'
  where id = p_brief;
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = (select application_id from public.grant_strategy_briefs where id = p_brief) and b.id <> p_brief and b.status in ('ready', 'stale');
end $$;
select pg_temp.built(pg_temp.id('stl2'));
select pg_temp.built(pg_temp.id('i2'));
select pg_temp.built(pg_temp.id('ver2'));
delete from grant_jobs;

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.id('stl2'), 'proceed', null)$$, '22023', 'Submit the brief for approval first.',
  'the new brief is submitted before it is approved, as before');
select is((grant_review_counts((select id from clients where name = 'FA')) ->> 'briefs_waiting')::int, 0, 'and waits for no approval until then');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_brief_submit(pg_temp.id('stl2'))$$, '42501', null, 'an admin of another agency cannot submit it');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_brief_submit(pg_temp.id('stl2'))$$, 'staff submit it at drafting');
select lives_ok($$select grant_brief_submit(pg_temp.id('i2'))$$, 'and at internal review');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_submit(pg_temp.id('stl2'))$$, '22023', 'This brief was submitted for approval already.',
  'once: a second submission while the application is written is refused, whoever asks (S I-1)');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_brief_submit(pg_temp.id('stl2'))$$, '22023', null, 'the submitter''s own too');
select throws_ok($$select grant_brief_approve(pg_temp.id('stl2'), 'proceed', null)$$, 'GR004', null, 'staff cannot approve it (GR004)');
reset role;
select is(pg_temp.stage('d-stl') || ' ' || pg_temp.stage('i-stl'), 'drafting internal_review', 'submitting moves no stage here');
select is(pg_temp.events('d-stl') + pg_temp.events('i-stl'), 0, 'and writes no move');
select is((select row(submitted_by, submitted_at is not null)::text from grant_strategy_briefs where id = pg_temp.id('stl2')),
  '(55555555-5555-5555-5555-555555555555,t)', 'the brief says who submitted it');
select is(pg_temp.notes('grant_brief_submitted:' || pg_temp.id('stl2')), 'AA', 'the owners and admins are told it waits');
select is((select count(*)::int from audit_log where action = 'grant_brief.submit'), 2, 'each submission is audited');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((grant_review_counts((select id from clients where name = 'FA')) ->> 'briefs_waiting')::int, 2, 'the review queue counts both');
select throws_ok($$select grant_brief_approve(pg_temp.id('stl2'), 'proceed', null)$$, 'GR040', null,
  'Proceed still asks for the client''s confirmations of this build');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_signoff_add(pg_temp.so('d-stl', 'objectives')), grant_signoff_add(pg_temp.so('d-stl', 'budget')),
                         grant_signoff_add(pg_temp.so('i-stl', 'objectives')), grant_signoff_add(pg_temp.so('i-stl', 'budget'))$$,
  'the client''s confirmations are recorded again');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.id('stl2'), 'proceed', 'we guarantee this award')$$, 'GR044', null, 'a note with a promise is refused (GR044)');
reset role;
delete from grant_jobs;
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select grant_brief_approve(pg_temp.id('stl2'), 'proceed', 'Read the changed fact.')$$, 'an admin approves the new brief at drafting');
select lives_ok($$select grant_brief_approve(pg_temp.id('i2'), 'proceed', 'Read the changed fact.')$$, 'and at internal review');
reset role;
select is((select row(status, recommendation, approved_by)::text from grant_strategy_briefs where id = pg_temp.id('stl2')),
  '(approved,proceed,22222222-2222-2222-2222-222222222222)', 'it is approved as Proceed');
select is((select status from grant_strategy_briefs where application_id = pg_temp.app('d-stl') and version = 1), 'superseded', 'the stale one is superseded');
select is(pg_temp.stage('d-stl') || ' ' || pg_temp.stage('i-stl'), 'drafting internal_review', 'the approval moves no stage');
select is(pg_temp.events('d-stl') + pg_temp.events('i-stl'), 0, 'and writes no move');
select is((select count(*)::int from audit_log where action = 'grant_brief.approve'), 2, 'each approval has its own audit row');
select is(pg_temp.notes('grant_brief_approved:' || pg_temp.id('stl2')), 'AS', 'the person who submitted it and the assigned staff are told');
select is((select row(n.text like '%was approved: Proceed. Next: take the new research on the Writing page.', n.link like '%/writing')::text
           from notifications n where n.engine_key like 'grant_brief_approved:' || pg_temp.id('stl2') || '%'), '(t,t)',
  'with the step that comes next, and its link');
select is((select row(n.text like '%was approved: Proceed. Next: send the writing back to drafting on the Writing page, then take the new research there.', n.link like '%/writing')::text
           from notifications n where n.engine_key like 'grant_brief_approved:' || pg_temp.id('i2') || '%'), '(t,t)',
  'at internal review the send-back comes first: the research is taken at drafting only (M9)');
select is((select count(*)::int from grant_jobs where kind = 'recheck'), 2, 'each approval queues its re-check, as before');

-- ---------------------------------------------------------------- what stays refused

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_brief_submit(pg_temp.id('ver2'))$$, 'a NEEDS VERIFICATION application''s brief can be submitted');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.id('ver2'), 'proceed', null)$$, 'GR036', null, 'Proceed still asks for ELIGIBLE (GR036)');
select throws_ok($$select grant_brief_approve(pg_temp.only('d-cls'), 'proceed', null)$$, 'GR035', null, 'a stale brief is never approved (GR035)');
reset role;
-- a ready brief at client review, and one on the outside track at drafting
update grant_strategy_briefs set status = 'ready', stale_reason = null where application_id in (pg_temp.app('c-stl'), pg_temp.app('o-stl'));
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.only('c-stl'), 'proceed', null)$$, '22023', null, 'nothing is approved from client review on');
select throws_ok($$select grant_brief_submit(pg_temp.only('c-stl'))$$, '22023', null, 'nor submitted');
select throws_ok($$select grant_brief_approve(pg_temp.only('o-stl'), 'proceed', null)$$, '22023', null, 'nor approved on the outside track');
select throws_ok($$select grant_brief_submit(pg_temp.only('o-stl'))$$, '22023', null, 'nor submitted there');
reset role;

select * from finish();
rollback;
