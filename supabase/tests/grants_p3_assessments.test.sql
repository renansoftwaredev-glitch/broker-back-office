begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_briefs.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(28);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 31 (spec §4.7, §11; Review Focus 5; I7): stored assessments. grant_assessment_save (service role) refuses points on an
-- INELIGIBLE check, and makes an assessment the one shown only when it cites the application's latest check; a new check clears it.
-- Fixtures (superuser; rolled back): agency A has AA (admin), AS (staff, assigned to the funding client FA and on its workspace W1), A2 (staff,
-- assigned to FA, on its second workspace W2 only) and AU (staff, assigned to nothing); agency B has BA (admin) and the client FB; NP is
-- signed in and in no agency (the nearest a partner comes). W1 has an application on the grant g-1 with an older and a newer check; W2 has
-- one on the same grant.

-- ---------------------------------------------------------------- fixtures

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'), ('88888888-8888-8888-8888-888888888888'), ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-a', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-a', '88888888-8888-8888-8888-888888888888', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('FA', '55555555-5555-5555-5555-555555555555'), ('FA', '88888888-8888-8888-8888-888888888888')) v (n, u) on v.n = c.name;
insert into companies (client_id, name)
  select id, v.k from clients c join (values ('FA', 'K1'), ('FA', 'K2'), ('FB', 'KB')) v (n, k) on v.n = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name in ('K1', 'K2', 'KB');
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('K1', '55555555-5555-5555-5555-555555555555'), ('K2', '88888888-8888-8888-8888-888888888888')) v (k, u) on v.k = k.name;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'a-1', 'live', 'https://api.grants.gov', 'A grant', 'https://grants.gov/search-results-detail/a-1', 'posted', 'h-a-1');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'eligibility_review', 'needs_verification'
  from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o where k.name in ('K1', 'K2') and o.source_id = 'a-1';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.as_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role": "service_role"}', true) $$;
-- security definer: these look up rows the caller may not read
create function pg_temp.app(p_company text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a join public.grant_workspaces w on w.id = a.workspace_id join public.companies k on k.id = w.company_id
  where k.name = p_company $$;
create function pg_temp.check_of(p_trigger text) returns bigint language sql security definer as $$
  select id from public.grant_eligibility_checks where trigger = p_trigger $$;
create function pg_temp.latest(p_company text) returns bigint language sql security definer as $$
  select latest_assessment_id from public.grant_applications where id = pg_temp.app(p_company) $$;
-- an assessment as runAssessment sends it: 52 of 70 points, the rest as given
create function pg_temp.p(p_check bigint, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('eligibility_check_id', p_check, 'brief_id', null, 'match_points', 52, 'match_possible', 70, 'match_band', 'moderate',
    'match_hidden_reason', null, 'package_in_hand', 3, 'package_total', 9, 'research_confidence', 'low',
    'components', jsonb_build_object('match', '[]'::jsonb), 'inputs_hash', repeat('a', 64), 'engine_version', 'grants-assess-1',
    'computed_at', now()) || p_extra $$;

-- W1's checks: an older and a newer reading (the newer is the latest), an INELIGIBLE one for later, and one of W2's application
insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash,
                                      engine_version, trigger, checked_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, v.decision, 'open', 'h-a-1', 'grants-eligibility-1', v.trg, now() - v.ago
  from (values ('K1', 'needs_verification', 'manual', interval '2 hours'), ('K1', 'needs_verification', 'fact_change', interval '1 hour'),
               ('K1', 'ineligible', 'review_approved', interval '30 minutes'), ('K2', 'needs_verification', 'opportunity_change', interval '1 hour')) v (k, decision, trg, ago)
  join grant_applications a on a.id = pg_temp.app(v.k);
update grant_applications set latest_check_id = pg_temp.check_of('fact_change') where id = pg_temp.app('K1');
update grant_applications set latest_check_id = pg_temp.check_of('opportunity_change') where id = pg_temp.app('K2');

-- ---------------------------------------------------------------- who may save

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_assessment_save(pg_temp.app('K1'), pg_temp.p(pg_temp.check_of('fact_change')))$$, '42501', null,
  'a member (an admin, even) cannot save an assessment: the worker does (ruling P7)');
reset role;

-- ---------------------------------------------------------------- the latest check's assessment is the one shown

set local role service_role;
select pg_temp.as_service();
select lives_ok($$select grant_assessment_save(pg_temp.app('K1'), pg_temp.p(pg_temp.check_of('fact_change')))$$, 'the worker saves an assessment of the latest check');
reset role;
select is(pg_temp.latest('K1'), (select max(id) from grant_assessments), 'it is the application''s latest assessment');
select is(
  (select array[s.client_id = a.client_id, s.workspace_id = a.workspace_id, s.brief_id is null, s.match_points = 52.0, s.match_possible = 70.0,
                s.match_band = 'moderate', s.package_in_hand = 3, s.package_total = 9, s.research_confidence = 'low', s.engine_version = 'grants-assess-1',
                s.computed_at <= now()]
   from grant_assessments s join grant_applications a on a.id = s.application_id where s.id = pg_temp.latest('K1')),
  array[true, true, true, true, true, true, true, true, true, true, true],
  'the row holds the client and workspace of its application and what was sent');

-- an older reading of the same check saves, but never replaces a newer one (as grant_check_save)
set local role service_role;
select pg_temp.as_service();
select lives_ok($$select grant_assessment_save(pg_temp.app('K1'), pg_temp.p(pg_temp.check_of('fact_change'), jsonb_build_object('computed_at', now() - interval '5 minutes')))$$,
  'an assessment that read its data earlier still saves');
reset role;
select is(pg_temp.latest('K1'), (select min(id) from grant_assessments), 'and the newer reading stays the one shown');

-- ---------------------------------------------------------------- a new check clears it (Review Focus 5)

update grant_applications set stage = 'client_information_needed' where id = pg_temp.app('K1');
select isnt(pg_temp.latest('K1'), null, 'a change that leaves the latest check alone keeps the assessment');
update grant_applications set latest_check_id = pg_temp.check_of('review_approved') where id = pg_temp.app('K1');
-- (the INELIGIBLE check, saved by the review_approved trigger, stands in for any newer check here)
select is(pg_temp.latest('K1'), null, 'a new latest check clears latest_assessment_id');
select ok((select count(*) = 2 from grant_assessments where application_id = pg_temp.app('K1')), 'the cleared assessments stay as history');

-- an assessment computed from the older check is saved as history but never becomes the one shown
set local role service_role;
select pg_temp.as_service();
select lives_ok($$select grant_assessment_save(pg_temp.app('K1'), pg_temp.p(pg_temp.check_of('fact_change')))$$,
  'an assessment of an older check saves');
reset role;
select is(pg_temp.latest('K1'), null, 'an assessment for an older check does not become the latest');

-- ---------------------------------------------------------------- INELIGIBLE: no match (spec §11.1)

set local role service_role;
select pg_temp.as_service();
select throws_ok($$select grant_assessment_save(pg_temp.app('K1'), pg_temp.p(pg_temp.check_of('review_approved')))$$, '23514', null,
  'points on an INELIGIBLE check are refused');
select throws_ok($$select grant_assessment_save(pg_temp.app('K1'), pg_temp.p(pg_temp.check_of('review_approved'), '{"match_hidden_reason": "ineligible"}'))$$,
  '23514', null, 'points beside the hidden reason are refused too');
select lives_ok($$select grant_assessment_save(pg_temp.app('K1'), pg_temp.p(pg_temp.check_of('review_approved'),
                  '{"match_points": null, "match_possible": null, "match_band": null, "match_hidden_reason": "ineligible"}'))$$,
  'an INELIGIBLE check saves with no points and its reason');
reset role;
select is((select array[match_hidden_reason, coalesce(match_points::text, 'none')] from grant_assessments where id = pg_temp.latest('K1')),
  array['ineligible', 'none'], 'and it is the one shown: no match');

set local role service_role;
select pg_temp.as_service();
select throws_ok($$select grant_assessment_save(pg_temp.app('K2'), pg_temp.p(pg_temp.check_of('opportunity_change'),
                   '{"match_points": null, "match_possible": null, "match_band": null}'))$$,
  '23514', null, 'null points with no hidden reason fail (23514)');
select throws_ok($$select grant_assessment_save(pg_temp.app('K2'), pg_temp.p(pg_temp.check_of('opportunity_change'),
                   '{"match_points": null, "match_possible": null, "match_band": null, "match_hidden_reason": "ineligible"}'))$$,
  '23514', null, 'a match is never hidden on a check that is not INELIGIBLE');
select throws_ok($$select grant_assessment_save(pg_temp.app('K2'), pg_temp.p(pg_temp.check_of('fact_change')))$$, '22023', null,
  'a check of another application is refused');
select throws_ok($$select grant_assessment_save(pg_temp.app('K2'), pg_temp.p(pg_temp.check_of('opportunity_change'), '{"note": "x"}'))$$, '22023', null,
  'an unknown field is refused');
-- Task 42a (Gate 3C M-8): test data gets no band, in the table itself (assess() already writes none)
select throws_ok($$select grant_assessment_save(pg_temp.app('K2'), pg_temp.p(pg_temp.check_of('opportunity_change'), '{"research_confidence": "test_data"}'))$$,
  '23514', null, 'a band on test data is refused');
select lives_ok($$select grant_assessment_save(pg_temp.app('K2'), pg_temp.p(pg_temp.check_of('opportunity_change')))$$, 'W2''s application is assessed');
reset role;
select throws_ok($$insert into grant_assessments (client_id, workspace_id, application_id, eligibility_check_id, package_in_hand, package_total,
                     research_confidence, components, inputs_hash, engine_version, computed_at)
                   select client_id, workspace_id, application_id, id, 0, 0, 'low', '{}', repeat('b', 64), 'grants-assess-1', now()
                   from grant_eligibility_checks where trigger = 'manual'$$,
  '23514', null, 'the table itself refuses null points with no hidden reason');

-- ---------------------------------------------------------------- who reads (the five-role read test)

create temp table seen_w1 as select count(*)::int as n from grant_assessments where application_id = pg_temp.app('K1');
grant select on seen_w1 to authenticated;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*)::int from grant_assessments), (select n from seen_w1), 'the assigned staff member reads the workspace''s assessments');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*)::int from grant_assessments), 0, 'unassigned staff of the agency read none');
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select is((select count(*)::int from grant_assessments where application_id = pg_temp.app('K1')), 0,
  'staff assigned to another workspace of the same client account read none of it');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from grant_assessments), 0, 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*)::int from grant_assessments), 0, 'a signed-in person in no agency (as a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_assessments$$, '42501', null, 'anonymous cannot read assessments');
reset role;

select * from finish();
rollback;
