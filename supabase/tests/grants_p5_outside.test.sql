begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(29);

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

-- Grant platform Phase 5 Task 6 (spec §4.2, §5.9, §9.5, D5-5; ruling PF-2): starting the outside track. Fixtures (superuser; rolled back): agency 1: O owner, A admin, S1 staff (on Wx), S2 staff (on Wy), both assigned to
-- client F (funding), U staff of the agency not assigned to F; companies Xylo Farms (Wx, contact cX) and Yarrow Mills (Wy, contact cY).
-- Agency 2: O2 owner of client G. P: signed in with a live session, member of no agency (the nearest a partner comes).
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
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('Xylo Farms'), ('Yarrow Mills')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || left(name, 1) from companies;

create temp table fx as
select (select id from clients where name = 'F') as f,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Yarrow Mills') as y,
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
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', (current_date + 60)::text, 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.', 'attachments', '[]'::jsonb) || p
$$;
grant execute on function pg_temp.rec(text, jsonb) to service_role;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select n, id from (values ('g1'), ('g2'), ('g3'), ('g4'), ('g5')) v (n), lateral grant_opportunity_upsert(pg_temp.rec(n));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
set local role service_role;
insert into ids select 'gfix', id from grant_opportunity_upsert(pg_temp.rec('gfix', '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'));
insert into ids select n, id from (values ('gfix2'), ('gfix3'), ('gfix4'), ('gfix5')) v (n),
  lateral grant_opportunity_upsert(pg_temp.rec(n, '{"data_origin": "fixture", "title": "TEST DATA: Another grant"}'));
reset role;
select set_config('app.grants_seed', '', true);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select n, grant_application_start(pg_temp.id('Wx'), pg_temp.id(g))
  from (values ('app', 'g1'), ('app_nv', 'g2'), ('app_st', 'g3'), ('app_c', 'g4'), ('app_pl', 'g5'), ('app_fx', 'gfix'), ('app_fi', 'gfix2'), ('app_ul', 'gfix3'), ('app_la', 'gfix4'), ('app_nc', 'gfix5')) v (n, g);
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
insert into ids select 'app_y', grant_application_start(pg_temp.id('Wy'), pg_temp.id('g1'));
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id(a), '44444444-4444-4444-4444-444444444444') from (values ('app'), ('app_fx')) v (a);
reset role;

-- the latest check of each application, as the engine would have saved it (superuser: an ELIGIBLE one needs an approved review to save)
create function pg_temp.chk(p_app text, p_decision text, p_hash text default null) returns void language plpgsql as $$
declare v_id bigint;
begin
  insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash,
                                        engine_version, trigger, checked_at)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, p_decision, 'open', coalesce(p_hash, o.content_hash), 'test', 'manual', now()
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id where a.id = pg_temp.id(p_app) returning id into v_id;
  update grant_applications set latest_check_id = v_id, eligibility_decision = p_decision where id = pg_temp.id(p_app);
end $$;
select pg_temp.chk('app', 'eligible');
select pg_temp.chk('app_nv', 'needs_verification');
select pg_temp.chk('app_st', 'eligible', 'an-older-version');
select pg_temp.chk('app_c', 'eligible');
select pg_temp.chk('app_pl', 'eligible');
select pg_temp.chk('app_y', 'eligible');
select pg_temp.chk('app_ul', 'needs_verification');
select pg_temp.chk('app_la', 'needs_verification');
-- the realistic path (M2): the engine's own save puts a test-data application at client_information_needed
create function pg_temp.save(p_app text) returns void language sql as $f$
  select grant_check_save(pg_temp.id(p_app), jsonb_build_object('decision', 'needs_verification', 'reasons', '["not_reviewed"]'::jsonb,
    'opportunity_status', 'open', 'readiness', 'on_track', 'days_left', 100, 'requirement_review_id', null, 'opportunity_hash', 'h',
    'facts_used', '[]'::jsonb, 'engine_version', 'grants-eligibility-1', 'trigger', 'manual', 'checked_by', null, 'checked_at', now(),
    'findings', '[]'::jsonb, 'what_changed', 'checked'))
$f$;
grant execute on function pg_temp.save(text) to service_role;
set local role service_role;
select pg_temp.save('app_fx');
reset role;
update grant_applications set lead_user_id = '77777777-7777-7777-7777-777777777777' where id = pg_temp.id('app_ul'); -- a lead who reaches nothing here
update grant_applications set lead_user_id = '33333333-3333-3333-3333-333333333333' where id = pg_temp.id('app_la'); -- the admin who starts it
select pg_temp.chk('app_fi', 'ineligible');
update grant_applications set prep_track = 'platform' where id = pg_temp.id('app_pl');
update grant_opportunities set source_status = 'closed' where id = pg_temp.id('g4');
update grant_workspaces set status = 'archived' where id = pg_temp.id('Wy');

-- a file of the fixture application's customer (the vault and the link are written by their own functions in the product)
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, x, 'business_document', 'x-one-1.pdf', 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid() from fx;
insert into ids select 'd_one', id from vault_documents;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select f, x, pg_temp.id('Wx'), pg_temp.id('d_one'), 'other' from fx;

-- ---------------------------------------------------------------- refusals
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app_nv'), 'drafting', 'The customer prepares the file by hand.')$$, 'GR513', null,
  'a live application at NEEDS VERIFICATION cannot start (GR513)');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app_st'), 'drafting', 'The customer prepares the file by hand.')$$, 'GR513', null,
  'an ELIGIBLE check of an older version of the grant is not current (GR513)');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app_fi'), 'drafting', 'The customer prepares the file by hand.')$$, 'GR513', null,
  'a test-data application at INELIGIBLE cannot start either (GR513)');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app_c'), 'drafting', 'The customer prepares the file by hand.')$$, 'GR006', null,
  'a Closed grant: GR006');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app_y'), 'drafting', 'The customer prepares the file by hand.')$$, 'GR014', null,
  'an archived workspace: GR014');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app_pl'), 'drafting', 'The customer prepares the file by hand.')$$, '22023', null,
  'a platform application cannot use this function');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app'), 'client_review', 'The customer prepares the file by hand.')$$, '22023', null,
  'a target other than drafting is refused (the internal approval makes the later move)');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app'), 'drafting', 'short')$$, '22023', null, 'a note needs 10 characters');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app_nc'), 'drafting', 'The customer prepares the file by hand.')$$, 'GR513', null,
  'an application with no check saved cannot start, live or test data (GR513)');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app'), 'drafting', 'The owner SSN is 123-45-6789 for this file.')$$, 'CR020', null,
  'a sensitive number in the note is refused (CR020)');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app'), 'drafting', 'The customer prepares the file by hand.')$$, 'GR004', null,
  'assigned staff cannot start it (GR004)');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app'), 'drafting', 'The customer prepares the file by hand.')$$, '42501', null,
  'unassigned staff do not reach it');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app'), 'drafting', 'The customer prepares the file by hand.')$$, '42501', null,
  'a member of another agency does not reach it');
reset role;
select is((select count(*) from grant_applications where prep_track = 'outside'), 0::bigint, 'the refusals started no track');

-- ---------------------------------------------------------------- the start
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$select grant_application_outside_move(pg_temp.id('app'), 'drafting', 'The customer prepares the file by hand.')$$,
  'an admin starts a live ELIGIBLE application');
reset role;
select is((select row(stage, prep_track)::text from grant_applications where id = pg_temp.id('app')), row('drafting', 'outside')::text,
  'it is at drafting on the outside track');
select is((select row(actor, from_stage, to_stage, note)::text from grant_application_events
           where application_id = pg_temp.id('app') order by id desc limit 1),
  row('33333333-3333-3333-3333-333333333333'::uuid, 'eligibility_review', 'drafting', 'The customer prepares the file by hand.')::text, 'with one event');
select is((select after from audit_log where action = 'grant_application.outside_move' and object_id = pg_temp.id('app')::text),
  '{"stage": "drafting", "prep_track": "outside"}'::jsonb, 'audited');
select is((select array_agg(user_id) from notifications where engine_key like 'gops:outside:' || pg_temp.id('app') || ':%'),
  array['44444444-4444-4444-4444-444444444444']::uuid[], 'the lead is told');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_application_outside_move(pg_temp.id('app'), 'drafting', 'The customer prepares the file by hand.')$$, '22023', null,
  'it starts once');
-- the Phase 4 merge (contract C-1): Phase 4 reads to_jsonb(a) ->> 'prep_track', so its writers refuse the application this function made
select throws_ok($$select grant_writing_start(pg_temp.id('app'))$$, '22023', 'This application is prepared outside the platform.',
  'Phase 4 starts no writing on the outside track');
select throws_ok($$select grant_writing_stage_move(pg_temp.id('app'), 'internal_review', 'Ready for our own review.')$$, '22023',
  'This application is prepared outside the platform.', 'and moves none of its stages');
select lives_ok($$select grant_application_outside_move(pg_temp.id('app_fx'), 'drafting', 'The customer prepares the file by hand.')$$,
  'a test-data application at NEEDS VERIFICATION starts');
select lives_ok($$select grant_application_outside_move(pg_temp.id('app_ul'), 'drafting', 'The customer prepares the file by hand.')$$,
  'an application whose lead no longer works on this customer starts');
select lives_ok($$select grant_application_outside_move(pg_temp.id('app_la'), 'drafting', 'The customer prepares the file by hand.')$$,
  'an application the lead starts themselves starts');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'vf', grant_version_begin(pg_temp.id('app_fx'), pg_temp.id('d_one'), 'outside_upload', null);
reset role;
select is((select row(a.stage, a.prep_track, v.test_data)::text from grant_applications a, grant_application_versions v
           where a.id = pg_temp.id('app_fx') and v.id = pg_temp.id('vf')), row('drafting', 'outside', true)::text,
  'and its next Phase 5 rows are test data (C-8)');
select is((select count(*) from notifications where engine_key like 'gops:outside:' || pg_temp.id('app_ul') || ':%'
                                                 or engine_key like 'gops:outside:' || pg_temp.id('app_la') || ':%'), 0::bigint,
  'a lead who reaches nothing here is not told (T1-a), nor a lead who made the move themselves');
select is(array[(select text from notifications where engine_key like 'gops:outside:' || pg_temp.id('app') || ':%'),
                (select text from notifications where engine_key like 'gops:outside:' || pg_temp.id('app_fx') || ':%')],
  array['Preparing the Xylo Farms application for Rural business grant g1 outside the platform has started. Upload the final file.',
        'Test data: Preparing the Xylo Farms application for TEST DATA: Rural business grant outside the platform has started. Upload the final file.'],
  'the live notice is plain; the test-data one starts with "Test data: "');
select is(array[has_function_privilege('anon', 'public.grant_application_outside_move(bigint, text, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_application_outside_move(bigint, text, text)', 'execute')],
  array[false, true], 'members call it; anonymous callers do not');

select * from finish();
rollback;
