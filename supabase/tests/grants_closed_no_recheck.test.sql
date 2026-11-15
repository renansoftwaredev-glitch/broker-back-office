begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(14);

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

-- Grant intelligence Task 23a fix round 1 (ruling T23-c; R3): an application whose grant is certainly closed, by GR006's own rule
-- (private.grant_opportunity_closed, through private.grant_application_closed), is never checked again: no re-check is queued for it by a
-- fact, a record change or the daily retry, and grant_check_save refuses it with GR006, so it keeps its decision, its stage and its task.
-- Fixtures (superuser; rolled back): agency 1 with O (owner) and S (staff, on W), client F (funding), company Xylo Farms (W, contact cX);
-- records "open" and "closing" (posted, closing in 2027), then "closing" closes at its source.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
  (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'Xylo Farms' from clients;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
create temp table fx as
select (select id from clients) as f, (select id from companies) as x, (select id from contacts) as cx;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant', 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', '2027-06-01', 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'attachments', '[]'::jsonb) || p
$$;
create function pg_temp.chk(p_decision text, p_at timestamptz) returns jsonb language sql stable as $$
  select jsonb_build_object('decision', p_decision,
           'reasons', case when p_decision = 'needs_verification' then '["not_reviewed"]'::jsonb else '[]'::jsonb end,
           'opportunity_status', 'open', 'readiness', 'on_track', 'days_left', 100, 'requirement_review_id', null, 'opportunity_hash', 'h',
           'facts_used', '[]'::jsonb, 'engine_version', 'grants-eligibility-1', 'trigger', 'fact_change', 'checked_by', null, 'checked_at', p_at,
           'findings', jsonb_build_array(jsonb_build_object('requirement_id', null, 'kind', 'review', 'outcome', 'unknown', 'severity', 'hard',
             'requirement_text', 'A person reviews the complete eligibility requirements', 'citation_url', 'https://grants.gov/x',
             'citation_section', 'Requirement review', 'fact_id', null, 'explanation', 'Not reviewed yet', 'missing', null,
             'action', 'Review the official requirements')),
           'what_changed', 'a fact was confirmed')
$$;
grant execute on function pg_temp.chk(text, timestamptz) to service_role;
-- the re-check jobs queued for applications, by name
create function pg_temp.queued() returns text[] language sql security definer as $$
  select coalesce(array_agg(a.name order by a.name), '{}') from public.grant_jobs j join ids a on a.id = (j.payload ->> 'application_id')::bigint
  where j.kind = 'recheck' and j.status = 'queued' and a.name like 'app%';
$$;
create function pg_temp.clear_jobs() returns void language plpgsql security definer as $$ begin
  if statement_timestamp() = transaction_timestamp() then raise exception 'run inside the test file''s transaction'; end if;
  delete from public.grant_jobs;
end $$;
grant execute on function pg_temp.queued(), pg_temp.clear_jobs() to authenticated, service_role;
create function pg_temp.state(p_name text) returns text language sql stable security definer as $$
  select row(a.stage, a.eligibility_decision, a.latest_check_id, a.missing_task_id, t.done_at is null,
             (select count(*) from public.grant_eligibility_checks k where k.application_id = a.id))::text
  from public.grant_applications a left join public.tasks t on t.id = a.missing_task_id where a.id = pg_temp.id(p_name)
$$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'W', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select 'open', id from grant_opportunity_upsert(pg_temp.rec('c1'));
insert into ids select 'closing', id from grant_opportunity_upsert(pg_temp.rec('c2'));
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'appO', grant_application_start(pg_temp.id('W'), pg_temp.id('open'));
insert into ids select 'appC', grant_application_start(pg_temp.id('W'), pg_temp.id('closing'));
reset role;
set local role service_role;
select grant_check_save(pg_temp.id('appC'), pg_temp.chk('needs_verification', now() - interval '1 hour'));
-- the grant closes at its source
select grant_opportunity_upsert(pg_temp.rec('c2', '{"source_status": "closed"}'));
reset role;
create temp table before as select pg_temp.state('appC') as s;
select pg_temp.clear_jobs();

select is(array[private.grant_application_closed(pg_temp.id('appC')), private.grant_application_closed(pg_temp.id('appO'))], array[true, false],
  'an application is closed exactly when its grant is, by GR006''s rule');
select matches((select s from before), '^\(client_information_needed,needs_verification,[0-9]+,[0-9]+,t,1\)$',
  'before: the closed grant''s application needs verification, with its open task and one check');

-- a confirmed fact
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_fact_add(pg_temp.id('W'), 'state', 'Based in Texas', '"TX"', 'staff_entry', true, 'Checked the state filing');
reset role;
select is(pg_temp.queued(), array['appO'], 'a confirmed fact re-checks the open grant''s application, not the closed one''s');

-- the record changes, or a review is approved: the fan-out
select pg_temp.clear_jobs();
set local role service_role;
select is(grant_recheck_fanout(pg_temp.id('closing')), 0, 'a change to the closed grant queues no re-check, and counts none');
select is(grant_recheck_fanout(pg_temp.id('open')), 1, 'the open grant''s still does');
reset role;
select is(private.grant_recheck_enqueue(pg_temp.id('appC'), (select f from fx), 'manual'), null::bigint, 'the enqueue itself skips it');
select is(pg_temp.queued(), array['appO'], 'nothing was queued for the closed grant''s application');

-- the daily retry
select pg_temp.clear_jobs();
insert into grant_jobs (kind, payload, client_id, status, created_at, finished_at, last_error_code)
select 'recheck', jsonb_build_object('application_id', pg_temp.id(n), 'trigger', 'fact_change'), f, 'failed', now() - interval '2 hours',
       now() - interval '1 hour', 'DB_57014' from fx, unnest(array['appO', 'appC']) n;
select is(private.grant_rechecks_retry(), 1, 'the daily retry queues the open grant''s failed re-check only');
select is(pg_temp.queued(), array['appO'], 'and never the closed grant''s');

-- a check that read its data while the grant was open, saved after it closed (a job queued before, or Check eligibility by hand)
set local role service_role;
select throws_ok($$select grant_check_save(pg_temp.id('appC'), pg_temp.chk('eligible', now()))$$, 'GR006', 'This grant is closed.',
  'grant_check_save refuses a closed grant''s application with GR006');
select lives_ok($$select grant_check_save(pg_temp.id('appO'), pg_temp.chk('needs_verification', now()))$$, 'an open grant''s check still saves');
reset role;
select is(pg_temp.state('appC'), (select s from before), 'the closed grant''s application keeps its decision, its stage, its task and its checks');

-- who calls what
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'private.grant_application_closed(bigint)', 'execute')),
  null, 'no API role calls the closed helper');
select is((select count(*) from pg_proc p
           where p.proname in ('grant_application_closed', 'grant_recheck_enqueue', 'grant_recheck_open', 'grant_rechecks_retry', 'grant_check_save')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
  5::bigint, 'every function this fix re-creates is a definer with an empty search_path');

select * from finish();
rollback;
