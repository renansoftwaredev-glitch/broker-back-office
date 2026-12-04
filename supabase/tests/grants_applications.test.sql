begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(102);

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

-- Grant intelligence Task 20 (spec §4.5, §4.3.2, §6, §8, §9.4, §9.6; R2, R3, F2): applications, their checks and findings, the re-check
-- queue and the missing-information task. Fixtures (superuser; rolled back):
-- agency 1: O owner, S1 staff (on Wx), S2 staff (on Wy), both assigned to client F (funding) with companies Xylo Farms (Wx, contact cX)
-- and Yarrow Mills (Wy, contact cY). Agency 2: O2 owner of client G with company Zinnia Labs (Wz, contact cZ, no staff).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u)
  where c.name = 'F';
insert into companies (client_id, name)
  select c.id, v.n from clients c join (values ('F', 'Xylo Farms'), ('F', 'Yarrow Mills'), ('G', 'Zinnia Labs')) v (c, n) on v.c = c.name;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || left(name, 1) from companies;

create temp table fx as
select (select id from agencies where name = 'agency-1') as ag1, (select id from agencies where name = 'agency-2') as ag2,
       (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Yarrow Mills') as y,
       (select id from companies where name = 'Zinnia Labs') as z,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy,
       (select id from contacts where first_name = 'cZ') as cz;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
-- the queue is the service role's: these read and change it as the superuser, whatever role the test is in
create function pg_temp.clear_jobs() returns void language plpgsql security definer as $$ begin
  if statement_timestamp() = transaction_timestamp() then raise exception 'run inside the test file''s transaction'; end if;
  delete from public.grant_jobs;
end $$;
create function pg_temp.jobs_running() returns void language sql security definer as $$
  update public.grant_jobs set status = 'running' where kind = 'recheck';
$$;
grant execute on function pg_temp.clear_jobs(), pg_temp.jobs_running() to authenticated, service_role;
-- the re-check jobs queued, as "application trigger dedupe-key status"
create function pg_temp.rechecks() returns text[] language sql security definer as $$
  select coalesce(array_agg(concat_ws(' ', coalesce(a.name, 'opp'), j.payload ->> 'trigger',
                                      replace(j.dedupe_key, coalesce(j.payload ->> 'application_id', j.payload ->> 'opportunity_id'), '#'), j.status)
                            order by a.name, j.id), '{}')
  from public.grant_jobs j left join ids a on a.id = (j.payload ->> 'application_id')::bigint and a.name like 'app%'
  where j.kind = 'recheck';
$$;
grant execute on function pg_temp.rechecks() to authenticated, service_role;
-- a Grants.gov record as the worker sends it, with p's keys replacing the base ones
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant', 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', '2027-06-01', 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.', 'attachments', '[]'::jsonb) || p
$$;
-- the version of a named record now (fix wave A, F-A5: a review names the version it read)
create function pg_temp.hash(p_name text) returns text language sql stable security definer as $$
  select content_hash from public.grant_opportunities where id = (select id from ids where name = p_name)
$$;
-- a check as runCheck saves it, with p's keys replacing the base ones
create function pg_temp.chk(p_decision text, p_at timestamptz, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('decision', p_decision,
           'reasons', case when p_decision = 'needs_verification' then '["not_reviewed"]'::jsonb else '[]'::jsonb end,
           'opportunity_status', 'open', 'readiness', 'on_track', 'days_left', 100, 'requirement_review_id', null, 'opportunity_hash', 'h',
           'facts_used', '[]'::jsonb, 'engine_version', 'grants-eligibility-1', 'trigger', 'manual', 'checked_by', null, 'checked_at', p_at,
           'findings', jsonb_build_array(jsonb_build_object('requirement_id', null, 'kind', 'review', 'outcome', 'unknown', 'severity', 'hard',
             'requirement_text', 'A person reviews the complete eligibility requirements', 'citation_url', 'https://grants.gov/x',
             'citation_section', 'Requirement review', 'fact_id', null, 'explanation', 'Not reviewed yet', 'missing', null,
             'action', 'Review the official requirements')),
           'what_changed', 'a fact was confirmed') || p
$$;
grant execute on function pg_temp.chk(text, timestamptz, jsonb) to service_role;

-- workspaces (owners and admins make them)
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into ids select 'Wz', grant_workspace_create(g, z, cz, null) from fx;
reset role;

-- records (the worker's writer)
set local role service_role;
insert into ids select 'open', id from grant_opportunity_upsert(pg_temp.rec('a1'));
insert into ids select 'closed', id from grant_opportunity_upsert(pg_temp.rec('a2', '{"source_status": "closed"}'));
insert into ids select 'stated', id from grant_opportunity_upsert(pg_temp.rec('a3',
  '{"close_date": "2026-11-20", "close_at": "2026-11-20T22:00:00Z", "close_tz": "America/New_York", "close_time_basis": "stated"}'));
insert into ids select 'unknown', id from grant_opportunity_upsert(pg_temp.rec('a4', '{"close_date": "2026-12-01"}'));
insert into ids select 'reviewed', id from grant_opportunity_upsert(pg_temp.rec('a5',
  '{"close_date": "2026-11-15", "close_at": "2026-11-15T22:00:00Z", "close_tz": "America/New_York", "close_time_basis": "stated"}'));
insert into ids select 'forecast', id from grant_opportunity_upsert(pg_temp.rec('a6', '{"source_status": "forecasted", "close_date": "2020-01-01"}'));
insert into ids select 'archived', id from grant_opportunity_upsert(pg_temp.rec('a7', '{"source_status": "archived"}'));
insert into ids select 'rules', id from grant_opportunity_upsert(pg_temp.rec('a8'));
insert into ids select 'w', id from grant_opportunity_upsert(pg_temp.rec('a9'));
insert into ids select 'program', id from grant_opportunity_upsert('{"source_key": "sam_listings", "source_id": "10.001", "data_origin": "live",
  "retrieved_from": "https://api.sam.gov", "record_type": "program", "title": "A program", "official_url": "https://sam.gov/fal/10.001",
  "source_status": "inactive"}'::jsonb);
reset role;

-- agency 1's approved review of "reviewed", with the funder's stated deadline (it wins over close_at, as Task 14's effectiveDeadline); the
-- record read in full first (fix wave A, F-A1), and its one sentence resolved (F-A5: the database derives complete)
update grant_opportunities set detail_retrieved_at = now() where id = pg_temp.id('reviewed');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'rv', grant_requirement_review_save(jsonb_build_object('agency_id', ag1, 'opportunity_id', pg_temp.id('reviewed'),
  'content_hash', pg_temp.hash('reviewed'), 'sentences', '["For-profit businesses."]'::jsonb, 'no_requirement', '[{"quote": "For-profit businesses."}]'::jsonb,
  'sources_read', '[{"url": "https://grants.gov/search-results-detail/a5", "retrieved_on": "2026-11-14"}]'::jsonb, 'missing_sources', '[]'::jsonb,
  'deadline_at', '2026-11-25T22:00:00Z', 'deadline_tz', 'America/New_York',
  'deadline_citation', '{"quote": "Applications are due Nov 25 at 5 PM ET.", "url": "https://grants.gov/nofo.pdf"}'::jsonb)) from fx;
select grant_requirement_review_approve(pg_temp.id('rv'));
reset role;

-- ---------------------------------------------------------------- GR006: only a certain close (Task 14's rule in SQL)

create function pg_temp.closed(p_name text, p_now text, p_agency text default 'ag1') returns boolean language sql as $$
  select private.grant_opportunity_closed(pg_temp.id(p_name), case p_agency when 'ag1' then (select ag1 from fx) else (select ag2 from fx) end,
                                          p_now::timestamptz)
$$;
select is(array[pg_temp.closed('stated', '2026-11-20T21:59:59Z'), pg_temp.closed('stated', '2026-11-20T22:00:00Z')], array[false, true],
  'a stated close: open one second before, closed at the instant');
select is(array[pg_temp.closed('unknown', '2026-12-02T10:59:59Z'), pg_temp.closed('unknown', '2026-12-02T11:00:00Z')], array[false, true],
  'time unknown: open until the close day ends in Pacific/Pago_Pago (one second before), closed at that instant');
select is(array[pg_temp.closed('unknown', '2026-12-01T00:00:00Z')], array[false], 'time unknown: never closed on its close day');
select is(array[pg_temp.closed('reviewed', '2026-11-25T21:59:59Z'), pg_temp.closed('reviewed', '2026-11-25T22:00:00Z')], array[false, true],
  'the approved review''s stated deadline wins over close_at: open one second before it, closed at it');
select is(pg_temp.closed('reviewed', '2026-11-20T00:00:00Z', 'ag2'), true, 'another agency''s review does not count: its close_at decides');
select is(array[pg_temp.closed('closed', '2020-01-01T00:00:00Z'), pg_temp.closed('archived', '2020-01-01T00:00:00Z')], array[true, true],
  'a record the source calls closed or archived is closed');
select is(array[pg_temp.closed('forecast', '2030-01-01T00:00:00Z'), pg_temp.closed('program', '2030-01-01T00:00:00Z')], array[false, false],
  'a forecast or a program listing is never certainly closed');

-- ---------------------------------------------------------------- starting an application

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'appX', grant_application_start(pg_temp.id('Wx'), pg_temp.id('open'));
select is((select row(client_id, workspace_id, opportunity_id, stage, eligibility_decision, latest_check_id, prep_days, created_by)::text
           from grant_applications where id = pg_temp.id('appX')),
  (select row(f, pg_temp.id('Wx'), pg_temp.id('open'), 'eligibility_review', null::text, null::bigint, 21,
              '44444444-4444-4444-4444-444444444444'::uuid)::text from fx),
  'staff start an application at eligibility_review, 21 days to prepare by default');
select is((select array_agg(row(actor, from_stage, to_stage, note)::text) from grant_application_events where application_id = pg_temp.id('appX')),
  array[row('44444444-4444-4444-4444-444444444444'::uuid, 'discovered', 'eligibility_review', 'Application started')::text],
  'the start writes one event: discovered to eligibility_review');
select is(grant_application_start(pg_temp.id('Wx'), pg_temp.id('open')), pg_temp.id('appX'), 'starting it again returns the same application');
select throws_ok($$select grant_application_start(pg_temp.id('Wx'), pg_temp.id('closed'))$$, 'GR006', 'This grant is closed.',
  'a closed record raises GR006');
select throws_ok($$select grant_application_start(pg_temp.id('Wy'), pg_temp.id('open'))$$, '42501', 'workspace not found',
  'staff of Wx cannot start one on Wy');
select throws_ok($$select grant_application_start(pg_temp.id('Wx'), 999999999)$$, 'GR021', 'grant not found', 'a record that does not exist');
select throws_ok($$select grant_application_start(pg_temp.id('Wx'), pg_temp.id('w'), 0)$$, '23514', null, 'prep days from 1');
insert into ids select 'appW', grant_application_start(pg_temp.id('Wx'), pg_temp.id('w'), 30);
select is((select prep_days from grant_applications where id = pg_temp.id('appW')), 30, 'prep days as given');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
insert into ids select 'appY', grant_application_start(pg_temp.id('Wy'), pg_temp.id('open'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into ids select 'appZ', grant_application_start(pg_temp.id('Wz'), pg_temp.id('open'));
reset role;
select is((select count(*) from audit_log where action = 'grant_application.start'), 4::bigint, 'each start is audited once');
select is((select array_agg(dedupe_key order by id) from grant_jobs where kind = 'fetch_detail'),
  array['fetch_detail:' || pg_temp.id('open'), 'fetch_detail:' || pg_temp.id('w')],
  'a live Grants.gov record whose detail is older than 24 hours is fetched again, once');

-- ---------------------------------------------------------------- the check's save (service role, ruling P7)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_check_save(pg_temp.id('appX'), pg_temp.chk('eligible', now()))$$, '42501', null,
  'members cannot save a check');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'fx1', grant_fact_add(pg_temp.id('Wx'), 'state', 'Based in Texas', '"TX"', 'staff_entry', false, null);
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
insert into ids select 'fy1', grant_fact_add(pg_temp.id('Wy'), 'state', 'Based in Ohio', '"OH"', 'staff_entry', false, null);
reset role;

set local role service_role;
select throws_ok($$select grant_check_save(pg_temp.id('appX'), pg_temp.chk('eligible', now(), '{"secret": 1}'))$$, '22023', 'Unknown field: secret',
  'an unknown field is refused');
select throws_ok($$select grant_check_save(pg_temp.id('appX'), pg_temp.chk('eligible', now() + interval '1 hour'))$$, '22023', null,
  'a check read in the future is refused');
select throws_ok($$select grant_check_save(pg_temp.id('appX'), pg_temp.chk('eligible', now(), '{"checked_at": "2026-11-14 10:00"}'))$$, '22023', null,
  'a time without its offset is refused');
-- residual E1: these two use Needs verification, as an Eligible check without its review is refused (GR047) before anything is written
select throws_ok($$select grant_check_save(pg_temp.id('appX'), pg_temp.chk('needs_verification', now(),
    jsonb_build_object('findings', jsonb_build_array(jsonb_build_object('requirement_id', 999999999, 'kind', 'applicant_type', 'outcome', 'met',
      'severity', 'hard', 'requirement_text', 'x', 'citation_url', 'https://grants.gov/x', 'explanation', 'x')))))$$, '23503', null,
  'a finding citing a requirement that does not exist is refused (23503)');
select throws_ok($$select grant_check_save(pg_temp.id('appX'), pg_temp.chk('needs_verification', now(),
    jsonb_build_object('findings', jsonb_build_array(jsonb_build_object('requirement_id', null, 'kind', 'for_profit', 'outcome', 'met',
      'severity', 'hard', 'requirement_text', 'x', 'citation_url', 'https://grants.gov/x', 'explanation', 'x', 'fact_id', pg_temp.id('fy1'))))));
    set constraints all immediate$$, -- Task 23b: the key is checked at commit
  '23503', null, 'a finding citing another workspace''s fact is refused (R1)');
select throws_ok($$select grant_check_save(999999999, pg_temp.chk('eligible', now()))$$, '22023', 'application not found', 'no such application');
-- the first check: needs verification, an hour ago
insert into ids select 'k1', grant_check_save(pg_temp.id('appX'), pg_temp.chk('needs_verification', now() - interval '1 hour',
  jsonb_build_object('checked_by', '44444444-4444-4444-4444-444444444444')));
reset role;

select is((select row(stage, eligibility_decision, latest_check_id)::text from grant_applications where id = pg_temp.id('appX')),
  row('client_information_needed', 'needs_verification', pg_temp.id('k1'))::text,
  'needs verification moves the stage to client_information_needed and sets the result');
select is((select row(client_id, workspace_id, opportunity_id, decision, reasons, opportunity_status, readiness, days_left, trigger, checked_by)::text
           from grant_eligibility_checks where id = pg_temp.id('k1')),
  (select row(f, pg_temp.id('Wx'), pg_temp.id('open'), 'needs_verification', '{not_reviewed}'::text[], 'open', 'on_track', 100, 'manual',
              '44444444-4444-4444-4444-444444444444'::uuid)::text from fx),
  'the check stores what it decided and how');
select is((select array_agg(row(kind, outcome, severity, action)::text order by id) from grant_eligibility_findings where check_id = pg_temp.id('k1')),
  array[row('review', 'unknown', 'hard', 'Review the official requirements')::text], 'its findings are stored');
select is((select array_agg(row(from_stage, to_stage, note, actor)::text order by id) from grant_application_events
           where application_id = pg_temp.id('appX') and from_stage = 'eligibility_review'),
  array[row('eligibility_review', 'client_information_needed', 'Eligibility check: Needs verification', '44444444-4444-4444-4444-444444444444'::uuid)::text],
  'the stage change writes its event');
select is((select row(t.title, t.contact_id, t.assignee_user_id, t.description, t.done_at)::text from tasks t
           join grant_applications a on a.missing_task_id = t.id where a.id = pg_temp.id('appX')),
  (select row('Get missing grant information', cx, '44444444-4444-4444-4444-444444444444'::uuid,
              '1 item is missing. Open the application to see it: /clients/' || f || '/grants/applications/' || pg_temp.id('appX'),
              null::timestamptz)::text from fx),
  'one task on the primary contact, assigned to the first assigned staff member, with the count and the link only (T20-b)');
-- R1 over §9.4 (T20-b): tasks are the client's, so staff of another workspace may read this one; it names no grant and no missing item
set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select array_agg(row(title, description)::text) from tasks where client_id = (select f from fx)),
  (select array[row('Get missing grant information',
                    '1 item is missing. Open the application to see it: /clients/' || f || '/grants/applications/' || pg_temp.id('appX'))::text] from fx),
  'staff of Wy see the task only as the generic title, the count and the link');
reset role;

set local role service_role;
insert into ids select 'k2', grant_check_save(pg_temp.id('appX'), pg_temp.chk('needs_verification', now() - interval '50 minutes'));
reset role;
select is((select count(*) from tasks where title = 'Get missing grant information' and client_id = (select f from fx)), 1::bigint,
  'a second needs-verification result keeps the one open task');
update tasks set done_at = now() where id = (select missing_task_id from grant_applications where id = pg_temp.id('appX'));
set local role service_role;
-- what counts: each hard finding not met (or with an action) once, by its missing item, else its action for its rule
insert into ids select 'k3', grant_check_save(pg_temp.id('appX'), pg_temp.chk('needs_verification', now() - interval '40 minutes',
  jsonb_build_object('findings', (select jsonb_agg(jsonb_build_object('requirement_id', null, 'kind', v.kind, 'outcome', v.outcome, 'severity', v.severity,
      'requirement_text', 'Rule ' || v.kind, 'citation_url', 'https://grants.gov/x', 'explanation', 'x', 'missing', v.missing, 'action', v.action))
    from (values ('review', 'unknown', 'hard', null, 'Review the official requirements'),
                 ('max_employees', 'unknown', 'hard', 'Number of employees', 'Add this fact'),
                 ('location', 'unknown', 'hard', 'Number of employees', null),
                 ('min_years', 'not_met', 'hard', null, 'Confirm this fact'),
                 ('naics', 'met', 'hard', null, null),
                 ('request_range', 'unknown', 'adjustable', 'Amount requested', null)) v (kind, outcome, severity, missing, action)))));
reset role;
select is((select array_agg(description) from tasks where title = 'Get missing grant information' and client_id = (select f from fx) and done_at is null),
  (select array['3 items are missing. Open the application to see them: /clients/' || f || '/grants/applications/' || pg_temp.id('appX')] from fx),
  'once staff closed it, the next needs-verification result opens a new one, with its own count');

-- a re-check that changes the decision: the stage returns, the task stays, the staff are told what changed. Residual E1: an Eligible check
-- names agency 1's approved, complete review of the record's current version, read in full (unapproved again after, as the review section
-- below starts from an unapproved review)
update grant_opportunities set detail_retrieved_at = now() where id = pg_temp.id('open');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'rv_k4', grant_requirement_review_save(jsonb_build_object('agency_id', ag1, 'opportunity_id', pg_temp.id('open'),
  'content_hash', pg_temp.hash('open'), 'sentences', '["For-profit businesses."]'::jsonb, 'no_requirement', '[{"quote": "For-profit businesses."}]'::jsonb,
  'sources_read', '[{"url": "https://grants.gov/search-results-detail/a1", "retrieved_on": "2026-11-14"}]'::jsonb, 'missing_sources', '[]'::jsonb)) from fx;
select grant_requirement_review_approve(pg_temp.id('rv_k4'));
reset role;
set local role service_role;
insert into ids select 'k4', grant_check_save(pg_temp.id('appX'), pg_temp.chk('eligible', now() - interval '30 minutes',
  jsonb_build_object('trigger', 'fact_change', 'reasons', '[]'::jsonb, 'requirement_review_id', pg_temp.id('rv_k4'), 'opportunity_hash', pg_temp.hash('open'))));
reset role;
update grant_requirement_reviews set approved_at = null, approved_by = null where id = pg_temp.id('rv_k4');
select is((select row(stage, eligibility_decision, latest_check_id)::text from grant_applications where id = pg_temp.id('appX')),
  row('eligibility_review', 'eligible', pg_temp.id('k4'))::text, 'an eligible re-check returns the stage to eligibility_review');
select is((select count(*) from tasks t join grant_applications a on a.missing_task_id = t.id where a.id = pg_temp.id('appX') and t.done_at is null),
  1::bigint, 'the task stays open: staff close it');
select is((select array_agg(row(user_id, text, link)::text) from notifications where engine_key like 'grant_application_decision:%'),
  (select array[row('44444444-4444-4444-4444-444444444444'::uuid,
                    'Xylo Farms: Rural business grant is now Eligible (was Needs verification). What changed: a fact was confirmed.',
                    '/clients/' || f || '/grants/applications/' || pg_temp.id('appX'))::text] from fx),
  'the assigned staff are told once, with what changed');

-- concurrent re-checks: an older reading saved later never replaces the newer one
set local role service_role;
insert into ids select 'k5', grant_check_save(pg_temp.id('appX'), pg_temp.chk('needs_verification', now() - interval '35 minutes',
  '{"trigger": "fact_change"}'));
reset role;
select is((select row(stage, eligibility_decision, latest_check_id)::text from grant_applications where id = pg_temp.id('appX')),
  row('eligibility_review', 'eligible', pg_temp.id('k4'))::text, 'a check read before the latest one is kept as history only');
select is((select count(*) from grant_eligibility_checks where application_id = pg_temp.id('appX')), 5::bigint, 'every check is kept');
select is((select count(*) from notifications where engine_key like 'grant_application_decision:%'), 1::bigint, 'and tells nobody');

-- a manual check that changes the decision tells nobody (the person who ran it sees it)
set local role service_role;
insert into ids select 'k6', grant_check_save(pg_temp.id('appX'), pg_temp.chk('ineligible', now() - interval '20 minutes', '{"reasons": []}'));
reset role;
select is((select row(stage, eligibility_decision)::text from grant_applications where id = pg_temp.id('appX')),
  row('eligibility_review', 'ineligible')::text, 'ineligible stays at eligibility_review');
select is((select count(*) from notifications where engine_key like 'grant_application_decision:%'), 1::bigint, 'a manual check tells nobody');

-- ---------------------------------------------------------------- who reads (spec §8)

set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select array[(select count(*) from grant_applications where workspace_id = pg_temp.id('Wx')),
                        (select count(*) from grant_application_events where workspace_id = pg_temp.id('Wx')),
                        (select count(*) from grant_eligibility_checks where workspace_id = pg_temp.id('Wx')),
                        (select count(*) from grant_eligibility_findings where workspace_id = pg_temp.id('Wx'))]),
  array[0, 0, 0, 0]::bigint[], 'staff of Wy cannot read Wx''s applications, events, checks or findings');
select is((select count(*) from grant_applications), 1::bigint, 'staff of Wy read Wy''s application');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array[(select count(*) from grant_applications where workspace_id = pg_temp.id('Wx')),
                        (select count(*) from grant_eligibility_checks where workspace_id = pg_temp.id('Wx')),
                        (select count(*) from grant_eligibility_findings where workspace_id = pg_temp.id('Wx'))]),
  array[2, 6, 11]::bigint[], 'staff of Wx read them');
select throws_ok($$insert into grant_applications (client_id, workspace_id, opportunity_id) select f, pg_temp.id('Wx'), pg_temp.id('w') from fx$$,
  '42501', null, 'members write no application directly');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*) from grant_applications), 3::bigint, 'the owner reads every application of the agency');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_applications), 1::bigint, 'another agency''s owner reads only its own');
reset role;

-- M-1: engine text longer than a finding's column is cut to it, never a refused save
set local role service_role;
insert into ids select 'k_long', grant_check_save(pg_temp.id('appX'), pg_temp.chk('needs_verification', now() - interval '3 hours',
  jsonb_build_object('findings', jsonb_build_array(jsonb_build_object('requirement_id', null, 'kind', 'eligibility_text', 'outcome', 'unknown',
    'severity', 'hard', 'requirement_text', repeat('e', 25000), 'citation_url', 'https://grants.gov/x', 'citation_section', repeat('s', 400),
    'explanation', repeat('x', 3000), 'missing', repeat('m', 600), 'action', repeat('a', 600))))));
reset role;
select is((select array[char_length(requirement_text), char_length(citation_section), char_length(explanation), char_length(missing), char_length(action)]
           from grant_eligibility_findings where check_id = pg_temp.id('k_long')),
  array[20000, 300, 2000, 500, 500], 'each text is cut to its column''s bound');

-- ---------------------------------------------------------------- withdrawing

-- appW waits for the customer's information, with its open task
set local role service_role;
insert into ids select 'kw', grant_check_save(pg_temp.id('appW'), pg_temp.chk('needs_verification', now() - interval '10 minutes'));
reset role;
insert into ids select 'taskW', missing_task_id from grant_applications where id = pg_temp.id('appW');
set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_application_withdraw(pg_temp.id('appW'), 'Not a fit')$$, '42501', 'application not found',
  'staff of Wy cannot withdraw Wx''s application');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_application_withdraw(pg_temp.id('appW'), ' ')$$, 'GR022', null, 'a withdrawal needs its reason');
select throws_ok($$select grant_application_withdraw(pg_temp.id('appW'), 'SSN 123-45-6789')$$, 'GR022', null, 'never a sensitive number in it');
select lives_ok($$select grant_application_withdraw(pg_temp.id('appW'), 'The customer chose another program')$$, 'staff of Wx withdraw it');
select lives_ok($$select grant_application_withdraw(pg_temp.id('appW'), 'again')$$, 'withdrawing again changes nothing');
select throws_ok($$select grant_application_start(pg_temp.id('Wx'), pg_temp.id('w'))$$, '23505', 'This customer withdrew from this grant.',
  'a withdrawn application is not started again');
reset role;
select is((select array_agg(row(from_stage, to_stage, note)::text order by id) from grant_application_events
           where application_id = pg_temp.id('appW') and to_stage = 'withdrawn'),
  array[row('client_information_needed', 'withdrawn', 'The customer chose another program')::text], 'one withdrawal event, with its reason');
select is((select array_agg(after ->> 'completed_task_id') from audit_log where action = 'grant_application.withdraw'),
  array[pg_temp.id('taskW')::text], 'audited once, naming the task it completed');
select is((select done_at is not null from tasks where id = pg_temp.id('taskW')), true,
  'withdrawing completes the open missing-information task (M-5)');
set local role service_role;
insert into ids select 'kw2', grant_check_save(pg_temp.id('appW'), pg_temp.chk('ineligible', now(), '{"trigger": "fact_change", "reasons": []}')); -- E1: not Eligible
reset role;
select is((select row(stage, latest_check_id, eligibility_decision, missing_task_id)::text from grant_applications where id = pg_temp.id('appW')),
  row('withdrawn', pg_temp.id('kw'), 'needs_verification', pg_temp.id('taskW'))::text,
  'a check of a withdrawn application is history only: no result, no stage, no task (M-4)');
select is((select count(*) from notifications where engine_key like 'grant_application_decision:' || pg_temp.id('appW') || ':%'), 0::bigint,
  'and tells nobody');

-- ---------------------------------------------------------------- re-checks queued by fact changes (spec §9.6)

select pg_temp.clear_jobs();
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'fx2', grant_fact_add(pg_temp.id('Wx'), 'entity_type', 'An LLC', '"llc"', 'staff_entry', false, null);
select is(pg_temp.rechecks(), '{}'::text[], 'an unconfirmed answer queues nothing');
select grant_fact_confirm(pg_temp.id('fx2'), 'Checked the state filing');
select is(pg_temp.rechecks(), array['appX fact_change recheck:application:# queued'],
  'confirming a fact queues one re-check of each open application of the workspace (not the withdrawn one)');
insert into ids select 'fx3', grant_fact_edit(pg_temp.id('fx1'), 'Based in Texas', '"TX"', 'Checked the address');
select is(pg_temp.rechecks(), array['appX fact_change recheck:application:# queued'], 'an edit while it waits joins the same re-check');
select pg_temp.jobs_running();
select grant_fact_reject(pg_temp.id('fx3'), 'Wrong state');
select is(pg_temp.rechecks(), array['appX fact_change recheck:application:# running', 'appX fact_change recheck:application:#:next queued'],
  'a change while a re-check runs queues one more after it (it may have read the facts before)');
select pg_temp.clear_jobs();
insert into ids select 'fx4', grant_fact_add(pg_temp.id('Wx'), 'certifications', 'Organic, until 2020',
  '{"organic": {"yes": true, "expires_on": "2020-01-01"}}', 'staff_entry', true, 'Saw the certificate');
select pg_temp.clear_jobs();
reset role;
set local role service_role;
select grant_facts_expire();
reset role;
select is(pg_temp.rechecks(), array['appX fact_expired recheck:application:# queued'], 'a fact that expires queues a fact_expired re-check');
select pg_temp.clear_jobs();
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_fact_add(pg_temp.id('Wx'), 'naics', 'NAICS 111', '"111"', 'staff_entry', true, 'Checked the filing');
select is(pg_temp.rechecks(), array['appX fact_change recheck:application:# queued'], 'a fact added confirmed queues one too');
reset role;

-- ---------------------------------------------------------------- re-checks queued by review and rule approvals, and the sync's fan-out

select pg_temp.clear_jobs();
update grant_opportunities set detail_retrieved_at = now() where id in (pg_temp.id('open'), pg_temp.id('rules')); -- read in full (F-A1)
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'rv_open', grant_requirement_review_save(jsonb_build_object('agency_id', ag1, 'opportunity_id', pg_temp.id('open'),
  'content_hash', pg_temp.hash('open'), 'sentences', '["For-profit businesses."]'::jsonb, 'no_requirement', '[{"quote": "For-profit businesses."}]'::jsonb,
  'sources_read', '[{"url": "https://grants.gov/search-results-detail/a1", "retrieved_on": "2026-11-14"}]'::jsonb, 'missing_sources', '[]'::jsonb)) from fx;
select is(pg_temp.rechecks(), '{}'::text[], 'saving a review queues nothing');
select grant_requirement_review_approve(pg_temp.id('rv_open'));
select is(pg_temp.rechecks(), array['appX review_approved recheck:application:# queued', 'appY review_approved recheck:application:# queued'],
  'approving a review re-checks the grant''s open applications of that agency only');
reset role;
select pg_temp.clear_jobs();
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'r1', grant_requirement_add(pg_temp.id('open'), jsonb_build_object('agency_id', ag1, 'kind', 'max_employees',
  'rule', '{"max": 500}'::jsonb, 'requirement_text', 'Fewer than 500 employees.', 'citation_url', 'https://grants.gov/nofo.pdf',
  'citation_section', 'NOFO p. 3')) from fx;
-- fix wave A, F-A3 (C-3): a new staff rule holds the decision at Needs verification, so it re-checks too
select is(pg_temp.rechecks(), array['appX review_approved recheck:application:# queued', 'appY review_approved recheck:application:# queued'],
  'adding a pending rule re-checks that agency''s open applications on the grant');
select pg_temp.clear_jobs();
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_requirement_decide(pg_temp.id('r1'), true, null);
select is(pg_temp.rechecks(), array['appX review_approved recheck:application:# queued', 'appY review_approved recheck:application:# queued'],
  'deciding a staff rule re-checks that agency''s open applications on the grant');
reset role;
select pg_temp.clear_jobs();
set local role service_role;
select is(grant_recheck_fanout(pg_temp.id('open')), 3, 'the sync''s re-check of a changed record reaches every open application');
reset role;
select is(pg_temp.rechecks(), array['appX opportunity_change recheck:application:# queued', 'appY opportunity_change recheck:application:# queued',
                                    'appZ opportunity_change recheck:application:# queued'], 'each with its own job and client');
select is((select array_agg(c.name order by j.id) from grant_jobs j join clients c on c.id = j.client_id where j.kind = 'recheck'),
  array['F', 'F', 'G'], 'each job is its application''s client''s');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_recheck_fanout(1)$$, '42501', null, 'members cannot call the fan-out');
reset role;

-- ---------------------------------------------------------------- a failed re-check runs again at the next daily sync (Task 18 handover)

select pg_temp.clear_jobs();
insert into grant_jobs (kind, payload, client_id, status, created_at, finished_at, last_error_code)
select 'recheck', jsonb_build_object('application_id', pg_temp.id('appX'), 'trigger', 'fact_change'), f, 'failed', now() - interval '10 minutes',
       now() - interval '5 minutes', 'DB_57014' from fx -- appX's newest check read its data 20 minutes ago, before this job was queued
union all
select 'recheck', jsonb_build_object('application_id', pg_temp.id('appY'), 'trigger', 'fact_change'), f, 'failed', now() - interval '2 hours',
       now() - interval '1 hour', 'DB_57014' from fx
union all
select 'recheck', jsonb_build_object('application_id', pg_temp.id('appW'), 'trigger', 'fact_change'), f, 'failed', now() - interval '2 hours',
       now() - interval '1 hour', 'DB_57014' from fx
union all
select 'recheck', jsonb_build_object('application_id', pg_temp.id('appX'), 'trigger', 'fact_change'), f, 'failed', now() - interval '5 days',
       now() - interval '5 days', 'DB_57014' from fx
union all
select 'recheck', '{"workspaceId": 1}', f, 'failed', now() - interval '2 hours', now() - interval '1 hour', 'bad_payload' from fx
union all
select 'recheck', jsonb_build_object('opportunity_id', pg_temp.id('open')), null, 'failed', now() - interval '2 hours', now() - interval '1 hour', 'DB_57014';
-- appY's check after its failure was saved since
set local role service_role;
select grant_check_save(pg_temp.id('appY'), pg_temp.chk('needs_verification', now()));
reset role;
select is(private.grant_rechecks_retry(), 2, 'the daily retry queues the failed re-checks of open applications with no check since, and the record''s');
select is((select array_agg(r order by r) from unnest(pg_temp.rechecks()) r where r like '% queued'),
  array['appX fact_change recheck:application:# queued', 'opp recheck:# queued'],
  'not the withdrawn one, nor one checked since, nor a bad payload, nor a failure older than two days');
select is((select count(*)::int from cron.job where jobname = 'grants-recheck-retry'), 0, 'the broker product does not schedule grants-recheck-retry');

-- ---------------------------------------------------------------- a staff rule approved for an older version counts as pending

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'r2', grant_requirement_add(pg_temp.id('rules'), jsonb_build_object('agency_id', ag1, 'kind', 'max_employees',
  'rule', '{"max": 50}'::jsonb, 'requirement_text', 'Fewer than 50 employees.', 'citation_url', 'https://grants.gov/nofo.pdf',
  'citation_section', 'NOFO p. 4')) from fx;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_requirement_decide(pg_temp.id('r2'), true, null);
reset role;
select is((select approved_hash = o.content_hash from grant_requirements q join grant_opportunities o on o.id = q.opportunity_id where q.id = pg_temp.id('r2')),
  true, 'approval records the version it was approved for');
set local role service_role;
select grant_opportunity_upsert(pg_temp.rec('a8', '{"title": "Rural business grant, amended"}'));
reset role;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'rv_rules', grant_requirement_review_save(jsonb_build_object('agency_id', ag1, 'opportunity_id', pg_temp.id('rules'),
  'content_hash', pg_temp.hash('rules'), 'sentences', '["For-profit businesses."]'::jsonb, 'no_requirement', '[{"quote": "For-profit businesses."}]'::jsonb,
  'sources_read', '[{"url": "https://grants.gov/search-results-detail/a8", "retrieved_on": "2026-11-14"}]'::jsonb, 'missing_sources', '[]'::jsonb)) from fx;
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('rv_rules'))$$, 'GR012', null,
  'a staff rule approved for the old version holds the review like a pending one');
select lives_ok($$select grant_requirement_decide(pg_temp.id('r2'), true, null)$$, 'it is approved again for the new version');
select throws_ok($$select grant_requirement_decide(pg_temp.id('r2'), true, null)$$, '22023', null, 'and is then decided');
select lives_ok($$select grant_requirement_review_approve(pg_temp.id('rv_rules'))$$, 'the review is then approved');
reset role;
select is((select approved_hash = o.content_hash from grant_requirements q join grant_opportunities o on o.id = q.opportunity_id where q.id = pg_temp.id('r2')),
  true, 'for the current version');

-- ---------------------------------------------------------------- the task's description is guarded like its title

select throws_ok($$insert into tasks (client_id, title, description) select f, 'x', 'SSN 123-45-6789' from fx$$, 'CR020', null,
  'a task description never holds a sensitive number');

-- ---------------------------------------------------------------- retention: applications that reached a stage, and per application (T4-d)

insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, x, 'grant_evidence', 'award-1.pdf', 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid() from fx;
insert into ids select 'doc', id from vault_documents where file_name = 'award-1.pdf';
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, x, pg_temp.id('Wx'), pg_temp.id('doc'), 'award_notice' from fx;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_retention_policy_save((select ag1 from fx), null, 'Awards', 'funder', null, null, 12, 'award_closeout', 'stage', null, true)$$,
  '23514', null, 'a stage rule names its stage');
select throws_ok($$select grant_retention_policy_save((select ag1 from fx), null, 'Awards', 'funder', null, null, 12, 'award_closeout', 'stage', null, true,
  'nope')$$, '23514', null, 'one of the application stages');
insert into ids select 'P_stage', grant_retention_policy_save(ag1, null, 'Awards', 'funder', null, null, 12, 'award_closeout', 'stage', null, true, 'awarded') from fx;
insert into ids select 'P_app', grant_retention_policy_save(ag1, null, 'This award''s contract', 'contract', null, null, 24, 'contract_end', 'all', null, true) from fx;
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_stage'), null, '2020-01-01', true);
reset role;
select is((select row(until, unknown, applied)::text from private.grant_retention_keep(pg_temp.id('doc'))), row(null::date, false, '{}'::bigint[])::text,
  'a stage rule does not apply before an application of the workspace reaches the stage');
-- a later phase moves the application to awarded (Phases 1–2 have no such move)
insert into grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage)
  select f, pg_temp.id('Wx'), pg_temp.id('appX'), null, 'submitted', 'awarded' from fx;
select is((select row(until, unknown, applied)::text from private.grant_retention_keep(pg_temp.id('doc'))),
  row('2021-01-01'::date, false, array[pg_temp.id('P_stage')])::text, 'once one reached it, the rule applies');
select is((select retain_until from vault_documents where id = pg_temp.id('doc')), '2021-01-01'::date, 'and the stored date follows at once');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_app'), null, '2020-01-01', true, pg_temp.id('appX'))$$, 'GR004', null,
  'staff cannot assign one');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_app'), null, '2020-01-01', true, pg_temp.id('appY'))$$, 'GR027',
  'application not found', 'an application of another workspace');
select lives_ok($$select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_app'), null, '2020-01-01', true, pg_temp.id('appX'))$$,
  'owners assign a rule to one application');
reset role;
select is((select row(until, applied)::text from private.grant_retention_keep(pg_temp.id('doc'))),
  row('2022-01-01'::date, array[pg_temp.id('P_stage'), pg_temp.id('P_app')])::text, 'the longest rule wins');
select is((select retain_until from vault_documents where id = pg_temp.id('doc')), '2022-01-01'::date, 'stored');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_app'), null, null, true, pg_temp.id('appX'));
reset role;
select is((select row(until, unknown)::text from private.grant_retention_keep(pg_temp.id('doc'))), row(null::date, true)::text,
  'an unknown event date on the application''s rule keeps the document');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_dispose_confirm(pg_temp.id('doc'), 'Retention ended')$$, 'GR003', null, 'and disposal is refused');
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P_app'), null, null, false, pg_temp.id('appX'));
reset role;
select is((select array_agg(application_id order by id) from grant_retention_assignments where workspace_id = pg_temp.id('Wx')),
  array[null::bigint], 'removing the application''s assignment keeps the workspace''s');
select is((select (after ->> 'application_id')::bigint from audit_log where action = 'grant_retention.assign' order by id desc limit 1 offset 1),
  pg_temp.id('appX'), 'the assignment''s audit names the application');

-- M-8: a record with applications is never deleted first (no product path deletes one; a stage policy must not silently stop applying)
select throws_ok($$delete from grant_opportunities where id = pg_temp.id('open'); set constraints all immediate$$, '23503', null, -- Task 23b: at commit
  'a record with applications cannot be deleted');

-- ---------------------------------------------------------------- the 13 stages of DIR §14 (ruling T20-a)

select lives_ok($$update grant_applications set stage = 'strategy_in_progress' where id = pg_temp.id('appZ');
                  update grant_applications set stage = 'strategy_approval' where id = pg_temp.id('appZ')$$,
  'the directive''s strategy stages are stages');
select throws_ok($$update grant_applications set stage = 'strategy_research' where id = pg_temp.id('appZ')$$, '23514', null,
  'a stage the directive does not name is refused');

-- ---------------------------------------------------------------- who calls what

select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['private.grant_stage_open(text)', 'private.grant_opportunity_closed(bigint, bigint, timestamptz)',
                             'private.grant_recheck_enqueue(bigint, bigint, text)', 'private.grant_recheck_open(bigint, bigint, text)',
                             'private.grant_facts_recheck()', 'private.grant_rules_recheck()', 'private.grant_rechecks_retry()',
                             'private.grant_retention_stage_reached()', 'private.grant_retention_keep(bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  null, 'no API role calls this migration''s private functions');
select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['public.grant_application_start(bigint, bigint, int)', 'public.grant_application_withdraw(bigint, text)',
                             'public.grant_check_save(bigint, jsonb)', 'public.grant_recheck_fanout(bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_application_start(bigint, bigint, int) authenticated', 'public.grant_application_withdraw(bigint, text) authenticated',
        'public.grant_check_save(bigint, jsonb) service_role', 'public.grant_recheck_fanout(bigint) service_role'],
  'members start and withdraw; only the service role saves a check and fans a record out (ruling P7)');
select is((select count(*) from pg_proc p
           where p.proname in ('grant_opportunity_closed', 'grant_recheck_enqueue', 'grant_recheck_open', 'grant_application_start',
                               'grant_application_withdraw', 'grant_check_save', 'grant_recheck_fanout', 'grant_facts_recheck', 'grant_rules_recheck',
                               'grant_rechecks_retry', 'grant_retention_stage_reached')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
  11::bigint, 'every definer of this migration has an empty search_path');

select * from finish();
rollback;
