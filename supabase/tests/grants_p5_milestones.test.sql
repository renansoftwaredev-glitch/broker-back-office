begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(60);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the public records and the queue too (agencies' delete takes only their own), under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
  delete from public.grant_jobs;
end $$;

-- Grant platform Phase 5 Task 2 (spec §5.2, §5.9; rulings PF-1, T1-a): milestones as CRM tasks and the date plan. Fixtures (superuser;
-- rolled back): agency 1: O owner, A admin, S1 staff (on Wx), S2 staff (on Wy), both assigned to client F (funding), U staff of the agency not
-- assigned to F; companies Xylo Farms (Wx, contact cX), Yarrow Mills (Wy, contact cY) and Zinnia Co (Wz, no contact, S1 on it). Agency 2:
-- O2 owner of client G. P: signed in with a live session, member of no agency (the nearest a partner comes).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
  (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
          ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
          ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
  on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('Xylo Farms'), ('Yarrow Mills'), ('Zinnia Co')) v (n)
  where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || left(name, 1) from companies where name <> 'Zinnia Co';

create temp table fx as
select (select id from clients where name = 'F') as f,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Yarrow Mills') as y,
       (select id from companies where name = 'Zinnia Co') as z,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', (current_date + 200)::text, 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.', 'attachments', '[]'::jsonb) || p
$$;
-- a record with a stated deadline at p_at (to the minute) in New York
create function pg_temp.dated(p_id text, p_at timestamptz) returns jsonb language sql stable as $$
  select pg_temp.rec(p_id, jsonb_build_object('close_at', to_char(date_trunc('minute', p_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'close_date', (date_trunc('minute', p_at) at time zone 'America/New_York')::date, 'close_tz', 'America/New_York', 'close_time_basis', 'stated'))
$$;
grant execute on function pg_temp.rec(text, jsonb), pg_temp.dated(text, timestamptz) to service_role;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
insert into ids select 'Wz', grant_workspace_create(f, z, null, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select 'far', id from grant_opportunity_upsert(pg_temp.dated('far', now() + interval '60 days'));
insert into ids select 'near', id from grant_opportunity_upsert(pg_temp.dated('near', now() + interval '5 days'));
insert into ids select 'rolling', id from grant_opportunity_upsert(pg_temp.rec('rolling', '{"rolling": true, "close_date": null}'));
insert into ids select 'notime', id from grant_opportunity_upsert(pg_temp.rec('notime', jsonb_build_object('close_date', current_date + 40)));
-- fix round 1 (ruling T2-b): a record with no date at all, and one whose stated deadline differs from its review's
insert into ids select 'revnodate', id from grant_opportunity_upsert(pg_temp.rec('revnodate', '{"close_date": null}'));
insert into ids select 'revdiff', id from grant_opportunity_upsert(pg_temp.dated('revdiff', now() + interval '60 days'));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'fixture', id from grant_opportunity_upsert(pg_temp.rec('fixture', '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'));
select set_config('app.grants_seed', '', true);
-- An agency's requirement review of a record with the funder's stated deadline at p_at (to the minute) in Chicago: approved or not, for the
-- record's current version unless p_hash names another (superuser; the grant_requirement_review_* functions write it in the product).
create function pg_temp.review(p_grant text, p_agency text, p_at timestamptz, p_approved boolean, p_hash text default null) returns void
language sql as $$
  insert into grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash, sources_read, eligibility_text_resolved, outcome,
                                         deadline_at, deadline_tz, deadline_citation, approved_by, approved_at)
  select a.id, o.id, coalesce(p_hash, o.content_hash), '[{"url": "https://grants.gov/x", "retrieved": "2026-11-16"}]', true, 'complete',
         date_trunc('minute', p_at), 'America/Chicago', '{"quote": "Applications are due at 5:00 PM Central.", "url": "https://grants.gov/x"}',
         case when p_approved then '11111111-1111-1111-1111-111111111111'::uuid end, case when p_approved then now() end
  from agencies a, grant_opportunities o where a.name = p_agency and o.id = pg_temp.id(p_grant);
$$;
select pg_temp.review('revnodate', 'agency-1', now() + interval '60 days', true);
select pg_temp.review('revdiff', 'agency-1', now() + interval '50 days', true);
select pg_temp.review('near', 'agency-1', now() + interval '30 days', false); -- not approved: the record's deadline stands
select pg_temp.review('far', 'agency-1', now() + interval '30 days', true, 'an older version'); -- another version: void
select pg_temp.review('notime', 'agency-2', now() + interval '30 days', true); -- another agency's
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || v.n, grant_application_start(pg_temp.id('Wx'), pg_temp.id(v.n))
  from (values ('far'), ('near'), ('rolling'), ('notime'), ('fixture'), ('revnodate'), ('revdiff')) v (n);
insert into ids select 'app_z', grant_application_start(pg_temp.id('Wz'), pg_temp.id('far'));
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id(v.n), '44444444-4444-4444-4444-444444444444')
  from (values ('app_far'), ('app_near'), ('app_rolling'), ('app_notime'), ('app_z'), ('app_revnodate'), ('app_revdiff')) v (n);
reset role;

-- ---------------------------------------------------------------- the date plan, the same three deadlines as milestones.test.ts

select is((select array_agg(row(kind, due_at, offset_days)::text order by offset_days desc)
           from private.grant_milestone_dates('2027-03-15T21:00:00Z', '2027-03-15', 'America/New_York', 'stated')),
  array[row('client_documents', '2027-03-01T22:00:00Z'::timestamptz, 14)::text, row('internal', '2027-03-08T22:00:00Z'::timestamptz, 7)::text,
        row('client_approval', '2027-03-11T22:00:00Z'::timestamptz, 4)::text, row('submit_by', '2027-03-13T22:00:00Z'::timestamptz, 2)::text],
  '14, 7, 4 and 2 days before 17:00 New York, each at 17:00 New York (as the unit test)');
select is((select due_at from private.grant_milestone_dates('2027-03-23T21:00:00Z', '2027-03-23', 'America/New_York', 'stated')
           where kind = 'client_documents'), '2027-03-09T22:00:00Z'::timestamptz,
  'across the clock change the wall time stays 17:00, an hour off a naive subtraction (as the unit test)');
select is((select array_agg(due_at order by offset_days desc)
           from private.grant_milestone_dates(null, '2027-03-15', 'America/New_York', 'unknown')),
  array['2027-03-01T14:00:00Z', '2027-03-08T14:00:00Z', '2027-03-11T14:00:00Z', '2027-03-13T14:00:00Z']::timestamptz[],
  'an unknown deadline time plans at 09:00 New York (as the unit test)');
select is((select array_agg(distinct planned_from)
           from private.grant_milestone_dates(null, '2027-03-15', 'America/New_York', 'unknown')),
  array['2027-03-15T13:00:00Z']::timestamptz[], 'and counts back from the close date at 09:00');
select is((select array_agg(due_at order by offset_days desc)
           from private.grant_milestone_dates('2027-03-15T22:00:00Z', '2027-03-15', 'America/Chicago', 'stated')),
  array['2027-03-01T23:00:00Z', '2027-03-08T23:00:00Z', '2027-03-11T23:00:00Z', '2027-03-13T23:00:00Z']::timestamptz[],
  'a reviewed 17:00 Central deadline plans at 17:00 Central (as the unit test''s effectiveDeadline case)');
select throws_ok($$select * from private.grant_milestone_dates(null, null, 'America/New_York', 'unknown')$$,
  'GR502', null, 'no date plans nothing (a rolling grant)');
select throws_ok($$select * from private.grant_milestone_dates(null, '2027-03-15', 'America/New_York', 'stated')$$,
  'GR502', null, 'nor a stated basis with no instant');

-- ---------------------------------------------------------------- the funder's deadline (ruling T2-b: effectiveDeadline, one case per branch)

select is((select row(d.*)::text from private.grant_ops_deadline(pg_temp.id('app_revdiff')) d),
  (select row(r.deadline_at, 'America/Chicago', 'stated', (r.deadline_at at time zone 'America/Chicago')::date)::text
   from grant_requirement_reviews r where r.opportunity_id = pg_temp.id('revdiff')),
  'the agency''s approved review of this version wins over the record''s stated deadline');
select is((select row(d.*)::text from private.grant_ops_deadline(pg_temp.id('app_revnodate')) d),
  (select row(r.deadline_at, 'America/Chicago', 'stated', (r.deadline_at at time zone 'America/Chicago')::date)::text
   from grant_requirement_reviews r where r.opportunity_id = pg_temp.id('revnodate')),
  'and gives a record with no date its deadline');
select is((select row(d.*)::text from private.grant_ops_deadline(pg_temp.id('app_far')) d),
  (select row(o.close_at, 'America/New_York', 'stated', o.close_date)::text from grant_opportunities o where o.id = pg_temp.id('far')),
  'a review of another version is void: the record''s stated deadline');
select is((select row(d.*)::text from private.grant_ops_deadline(pg_temp.id('app_near')) d),
  (select row(o.close_at, 'America/New_York', 'stated', o.close_date)::text from grant_opportunities o where o.id = pg_temp.id('near')),
  'so is a review not yet approved');
select is((select row(d.*)::text from private.grant_ops_deadline(pg_temp.id('app_notime')) d),
  (select row(null::timestamptz, null::text, 'unknown', o.close_date)::text from grant_opportunities o where o.id = pg_temp.id('notime')),
  'another agency''s review never counts: the close date, time and zone unknown');
select is((select row(d.*)::text from private.grant_ops_deadline(pg_temp.id('app_rolling')) d),
  row(null::timestamptz, null::text, 'unknown', null::date)::text, 'a rolling record with no review has no deadline');

-- ---------------------------------------------------------------- a milestone added by hand (spec §5.9, PF-1, T1-a)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'm1', grant_milestone_add(pg_temp.id('app_far'), 'client_documents', '2027-01-10T22:00:00Z', 'America/New_York',
  '44444444-4444-4444-4444-444444444444', '  Bank letters and the Xylo Farms lease  ');
select isnt(pg_temp.id('m1'), null, 'assigned staff add a milestone');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_far'), 'internal', now(), 'America/New_York', '66666666-6666-6666-6666-666666666666')$$,
  'GR501', null, 'the assignee must work on this customer''s grants: not staff of another workspace');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_far'), 'internal', now(), 'America/New_York', '55555555-5555-5555-5555-555555555555')$$,
  'GR501', null, 'nor staff of the agency not assigned to it');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_far'), 'internal', now(), 'America/New_York', null)$$, 'GR501', null, 'nor no one');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_far'), 'party', now(), 'America/New_York', '44444444-4444-4444-4444-444444444444')$$,
  '22023', null, 'a kind outside the list is refused');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_far'), 'internal', now(), 'Mars/Olympus', '44444444-4444-4444-4444-444444444444')$$,
  '22023', null, 'so is a zone that does not exist');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_far'), 'internal', null, 'America/New_York', '44444444-4444-4444-4444-444444444444')$$,
  '22023', null, 'and a milestone with no due time');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_far'), 'internal', now(), 'America/New_York', '44444444-4444-4444-4444-444444444444', repeat('x', 201))$$,
  '23514', null, 'a label is 200 characters at most');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_far'), 'internal', now(), 'America/New_York', '44444444-4444-4444-4444-444444444444', 'EIN 12-3456789')$$,
  'CR020', null, 'and never holds a sensitive number');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_z'), 'internal', now(), 'America/New_York', '44444444-4444-4444-4444-444444444444')$$,
  'P0002', null, 'a workspace with no primary contact has no contact to put the task on (its own code, review M1)');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_far'), 'internal', now(), 'America/New_York', '66666666-6666-6666-6666-666666666666')$$,
  '42501', null, 'staff not assigned to the workspace do not reach the application');
reset role;

select is((select row(t.client_id, t.contact_id, t.title, t.due_at, t.assignee_user_id, t.description, t.done_at)::text
           from grant_milestones m join tasks t on t.client_id = m.client_id and t.id = m.task_id where m.id = pg_temp.id('m1')),
  row((select f from fx), (select cx from fx), 'Grant milestone: client documents due', '2027-01-10T22:00:00Z'::timestamptz,
      '44444444-4444-4444-4444-444444444444'::uuid, '/clients/' || (select f from fx) || '/grants/applications/' || pg_temp.id('app_far'),
      null::timestamptz)::text,
  'the CRM task: on the primary contact, the kind''s words as title, the due time and assignee, and only the application''s link');
select is((select count(*) from tasks t where t.title like 'Grant milestone:%'
             and (t.title ~* 'rural business grant|xylo|bank letters' or t.description ~* 'rural business grant|xylo|bank letters')),
  0::bigint, 'no task names the grant, the company or the label (tasks are client-wide, spec §5.2)');
select is((select row(kind, label, due_tz, planned_from_close_at, offset_days, test_data, created_by)::text from grant_milestones where id = pg_temp.id('m1')),
  row('client_documents', 'Bank letters and the Xylo Farms lease', 'America/New_York', null::timestamptz, null::int, false,
      '44444444-4444-4444-4444-444444444444'::uuid)::text,
  'the milestone keeps the trimmed label (Phase 5 pages only), the zone, no plan and test_data false for a live grant');
select is((select count(*) from audit_log where action = 'grant_milestone.add' and object_type = 'grant_milestone' and object_id = pg_temp.id('m1')::text),
  1::bigint, 'and is audited');

-- ---------------------------------------------------------------- planning the dates (spec §5.2, §9.2)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'plan_far', (grant_milestone_plan(pg_temp.id('app_far')) -> 'made' ->> 0)::bigint;
reset role;
select is((select array_agg(row(m.kind, m.offset_days, t.title, t.assignee_user_id, t.contact_id)::text order by m.offset_days desc)
           from grant_milestones m join tasks t on t.client_id = m.client_id and t.id = m.task_id
           where m.application_id = pg_temp.id('app_far') and m.offset_days is not null),
  array[row('internal', 7, 'Grant milestone: internal review done', '44444444-4444-4444-4444-444444444444'::uuid, (select cx from fx))::text,
        row('client_approval', 4, 'Grant milestone: client approval received', '44444444-4444-4444-4444-444444444444'::uuid, (select cx from fx))::text,
        row('submit_by', 2, 'Grant milestone: submit by', '44444444-4444-4444-4444-444444444444'::uuid, (select cx from fx))::text],
  'a live grant 60 days out: milestone tasks for the lead, on the primary contact; the client documents step added by hand is not made again '
  || '(stage 2, T2 M3)');
select is((select count(*) from grant_milestones where application_id = pg_temp.id('app_far') and kind = 'client_documents'), 1::bigint,
  'one client documents milestone, the hand-added one');
select is((select count(*) from grant_milestones m join tasks t on t.client_id = m.client_id and t.id = m.task_id
           join grant_opportunities o on o.id = pg_temp.id('far')
           where m.application_id = pg_temp.id('app_far') and m.offset_days is not null and m.planned_from_close_at = o.close_at
             and m.due_tz = 'America/New_York' and not m.test_data
             and (t.due_at at time zone 'America/New_York')::time = (o.close_at at time zone 'America/New_York')::time
             and (t.due_at at time zone 'America/New_York')::date = (o.close_at at time zone 'America/New_York')::date - m.offset_days),
  3::bigint, 'each on its day before the deadline at the deadline''s wall time, planned from the deadline in its zone');
select is((select count(*) from audit_log where action = 'grant_milestone.plan' and object_id = pg_temp.id('app_far')::text), 1::bigint,
  'the plan is audited once');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_milestone_plan(pg_temp.id('app_far')), '{"made": [], "too_late": []}'::jsonb, 'planning again makes no second set');
select is(grant_milestone_plan(pg_temp.id('app_near')) -> 'too_late', '["client_documents", "internal"]'::jsonb,
  'a deadline 5 days out: the 14 and 7 day dates are too late to plan');
reset role;
select is((select array_agg(kind order by offset_days desc) from grant_milestones where application_id = pg_temp.id('app_near')),
  array['client_approval', 'submit_by'], 'and only the two still ahead are made');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_milestone_plan(pg_temp.id('app_rolling'))$$, 'GR502', null, 'a rolling grant has no deadline to plan from');
select lives_ok($$select grant_milestone_plan(pg_temp.id('app_notime'))$$, 'a close date with no time and no zone is planned');
reset role;
select is((select array_agg(distinct (t.due_at at time zone 'America/New_York')::time)
           from grant_milestones m join tasks t on t.client_id = m.client_id and t.id = m.task_id where m.application_id = pg_temp.id('app_notime')),
  array['09:00'::time], 'at 09:00, in New York when the record names no zone');
select is((select array_agg(distinct due_tz) from grant_milestones where application_id = pg_temp.id('app_notime')), array['America/New_York'],
  'and says which zone');
-- fix round 1 (ruling T2-b): the plan counts back from the funder's deadline of private.grant_ops_deadline
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(jsonb_array_length(grant_milestone_plan(pg_temp.id('app_revnodate')) -> 'made'), 4,
  'a record with no date but an approved review deadline is planned (no GR502)');
select lives_ok($$select grant_milestone_plan(pg_temp.id('app_revdiff'))$$, 'so is a record whose review states another deadline');
reset role;
select is((select count(*) from grant_milestones m join tasks t on t.client_id = m.client_id and t.id = m.task_id
           join grant_applications a on a.id = m.application_id
           join grant_requirement_reviews r on r.opportunity_id = a.opportunity_id and r.approved_at is not null
           where m.application_id in (pg_temp.id('app_revnodate'), pg_temp.id('app_revdiff')) and m.planned_from_close_at = r.deadline_at
             and m.due_tz = 'America/Chicago'
             and (t.due_at at time zone 'America/Chicago')::time = (r.deadline_at at time zone 'America/Chicago')::time
             and (t.due_at at time zone 'America/Chicago')::date = (r.deadline_at at time zone 'America/Chicago')::date - m.offset_days),
  8::bigint, 'both count back from the review''s deadline, at its wall time in its zone');
select is((select count(*) from grant_milestones m join grant_opportunities o on o.id = pg_temp.id('revdiff')
           where m.application_id = pg_temp.id('app_revdiff') and m.planned_from_close_at = o.close_at), 0::bigint,
  'the record''s own deadline is not used when the review states another');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_milestone_plan(pg_temp.id('app_fixture'))$$, 'GR501', null, 'an application with no lead has no one to plan for');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_application_lead_set(pg_temp.id('app_fixture'), '33333333-3333-3333-3333-333333333333')$$, 'the admin leads it');
select lives_ok($$select grant_milestone_plan(pg_temp.id('app_fixture'))$$, 'and plans the test grant''s dates');
select throws_ok($$select grant_milestone_plan(pg_temp.id('app_z'))$$, 'P0002', null, 'a workspace with no primary contact plans nothing');
reset role;
select is((select array_agg(distinct test_data) from grant_milestones where application_id = pg_temp.id('app_fixture')), array[true],
  'a fixture grant''s milestones are test data');
select is((select array_agg(distinct t.assignee_user_id) from grant_milestones m join tasks t on t.client_id = m.client_id and t.id = m.task_id
           where m.application_id = pg_temp.id('app_fixture')), array['33333333-3333-3333-3333-333333333333'::uuid], 'assigned to the lead');
update grant_workspaces set status = 'archived' where id = pg_temp.id('Wz');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_milestone_plan(pg_temp.id('app_z'))$$, 'GR014', null, 'an archived workspace plans nothing');
select throws_ok($$select grant_milestone_add(pg_temp.id('app_z'), 'internal', now(), 'UTC', '44444444-4444-4444-4444-444444444444')$$, 'GR014', null,
  'nor adds a milestone');
select throws_ok($$select grant_milestone_plan(999999999)$$, '42501', null, 'an application that does not exist');
reset role;

-- ---------------------------------------------------------------- who reads (the five-role read test)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from grant_milestones), 22::bigint, 'staff on the workspace read its milestones');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_milestones), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_milestones), 0::bigint, 'staff of another workspace in the same client account read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_milestones), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_milestones), 0::bigint, 'a signed-in person of no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_milestones$$, '42501', null, 'anonymous callers read nothing');
reset role;

-- ---------------------------------------------------------------- the task is the source of truth (D5-2)

delete from tasks t using grant_milestones m where m.id = pg_temp.id('m1') and t.client_id = m.client_id and t.id = m.task_id;
select is((select count(*) from grant_milestones where id = pg_temp.id('m1')), 0::bigint, 'deleting the task deletes its milestone');

select is(array[has_function_privilege('anon', 'public.grant_milestone_add(bigint, text, timestamptz, text, uuid, text)', 'execute'),
                has_function_privilege('anon', 'public.grant_milestone_plan(bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_milestone_add(bigint, text, timestamptz, text, uuid, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_milestone_plan(bigint)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_milestone_dates(timestamptz, date, text, text)', 'execute'),
                has_function_privilege('service_role', 'private.grant_milestone_dates(timestamptz, date, text, text)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_ops_deadline(bigint)', 'execute'),
                has_function_privilege('service_role', 'private.grant_ops_deadline(bigint)', 'execute')],
  array[false, false, true, true, false, false, false, false], 'members add and plan; anonymous callers cannot; the date and deadline helpers are SQL''s only');

select * from finish();
rollback;
