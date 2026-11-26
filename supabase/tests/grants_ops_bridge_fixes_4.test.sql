begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(12);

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

-- Phase 5 bridges B4 and B6, fix round 4 (task-b456-fix-4-brief.md, ruling 1; docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md):
-- public.grant_record_reads also says whether the record's source is read now (`source_reading`: on, and its last run succeeded within about a day) and
-- when it last was (`source_read_at`), from what the sources table already stores, which staff cannot read themselves; review-fix3.md I-1, m-2, m-4
-- (20261125004700): no longer listed only after a run that saved every listing, whether the caller is an owner or admin, one index. Fixtures (superuser; rolled back):
-- agency 1: O owner, S1 staff on Wx (Xylo Farms) of client F; one written application on a live grant of each synced source: gg (Grants.gov), sam
-- (SAM.gov), ca (the California portal).

insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
  (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'Xylo Farms' from clients;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
insert into grant_workspaces (client_id, company_id, primary_contact_id) select k.client_id, k.id, c.id from companies k join contacts c on c.company_id = k.id;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '44444444-4444-4444-4444-444444444444' from grant_workspaces;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, retrieved_at, last_verified_at)
  select v.k, v.g, 'live', 'https://api.example.gov', 'Rural grant ' || v.g, 'https://grants.gov/search-results-detail/' || v.g, v.s, 'h-' || v.g,
         now() - interval '5 days', now() - interval '5 days'
  from (values ('grants_gov', 'gg', 'posted'), ('sam_listings', 'sam', 'active'), ('ca_grants_portal', 'ca', 'active')) v (k, g, s);

create temp table ids (name text, id bigint);
grant select on ids to authenticated;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
with a as (
  insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'drafting', 'needs_verification' from grant_opportunities o, grant_workspaces w
  returning id, opportunity_id)
insert into ids select o.source_id, a.id from a join grant_opportunities o on o.id = a.opportunity_id;

-- each source as its sync leaves it (sources.ts setSourceState): Grants.gov ran whole two hours ago; SAM.gov's last run found no key (its last success
-- three days ago); the California portal ran an hour ago but its terms are not approved, so its daily sync is not queued (grant_source_usable)
update grant_sources set status = 'available', last_attempt_at = now() - interval '2 hours', last_success_at = now() - interval '2 hours' where key = 'grants_gov';
update grant_sources set status = 'unavailable', status_reason = 'Key not set', last_attempt_at = now() - interval '1 hour',
  last_success_at = now() - interval '3 days' where key = 'sam_listings';
update grant_sources set status = 'available', last_attempt_at = now() - interval '1 hour', last_success_at = now() - interval '1 hour', approved_by = null,
  approved_at = null where key = 'ca_grants_portal';

create function pg_temp.reads() returns text language sql as $$
  select coalesce(string_agg(i.name || ' ' || coalesce(r.source_reading::text, 'null') || ' ' || coalesce((now() - r.source_read_at)::text, 'never'), ', ' order by i.name), '')
  from public.grant_record_reads(array(select id from ids)) r join ids i on i.id = r.application_id $$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.reads(), 'ca false 01:00:00, gg true 02:00:00, sam false 3 days',
  'a source is read while it is on and its last run succeeded within about a day; a source with no key or whose terms are not approved is not, with its last success');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.reads(), 'ca false 01:00:00, gg true 02:00:00, sam false 3 days', 'staff on the workspace, who cannot read the sources table, read the same');
reset role;

-- the portal's terms approved; Grants.gov's last run failing
update grant_sources set approved_by = '11111111-1111-1111-1111-111111111111', approved_at = now() where key = 'ca_grants_portal';
update grant_sources set status = 'failing', last_error_code = 'http_503', last_attempt_at = now() - interval '1 hour' where key = 'grants_gov';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.reads(), 'ca true 01:00:00, gg false 02:00:00, sam false 3 days', 'approved terms put the portal back; a last run that failed stops Grants.gov');
reset role;

-- Grants.gov's last success more than about a day ago (a daily run that did not come), then never
update grant_sources set status = 'available', last_error_code = null, last_attempt_at = now() - interval '27 hours', last_success_at = now() - interval '27 hours'
where key = 'grants_gov';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select r.source_reading from grant_record_reads(array(select id from ids where name = 'gg')) r), false, 'a last success more than about a day ago is not read now');
reset role;
update grant_sources set last_attempt_at = null, last_success_at = null where key = 'grants_gov';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.reads(), 'ca true 01:00:00, gg false never, sam false 3 days', 'nor a source never read');
reset role;

select is(array(select r || ' ' || has_function_privilege(r, 'public.grant_record_reads(bigint[])', 'execute') from unnest(array['anon', 'authenticated', 'service_role']) r order by r),
  array['anon false', 'authenticated true', 'service_role false'], 'members read it, as before');

-- review-fix3.md I-1: SAM.gov and the portal say a grant is no longer listed only after a whole run that saved every listing it read; a run that could not
-- read or save some (grant_sources.last_run_skipped, which the sync records with its success), or did not count them, leaves it not known (`missed`)
create function pg_temp.gone() returns text language sql as $$
  select coalesce(string_agg(i.name || ' ' || r.gone || ' ' || r.missed || ' ' || coalesce(r.source_skipped::text, 'null'), ', ' order by i.name), '')
  from public.grant_record_reads(array(select id from ids)) r join ids i on i.id = r.application_id $$;
update grant_sources set last_success_at = now() - interval '1 day', last_run_skipped = 0 where key = 'sam_listings';
update grant_sources set last_success_at = now() - interval '1 day', last_run_skipped = 3 where key = 'ca_grants_portal';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.gone(), 'ca false true 3, gg false false null, sam true false 0',
  'a whole run after the last read that saved every listing says no longer listed; one that skipped some says not known, with how many');
reset role;
update grant_sources set last_run_skipped = null where key = 'sam_listings';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.gone(), 'ca false true 3, gg false false null, sam false true null', 'nor a run that did not count them');
reset role;
select ok(has_column_privilege('service_role', 'public.grant_sources', 'last_run_skipped', 'UPDATE'), 'the sync records the count');

-- review-fix3.md m-4: the Review and Sources pages are owners' and admins' only, so the guide links them only for them
create function pg_temp.admins() returns text language sql as $$
  select string_agg(distinct r.caller_admin::text, ',') from public.grant_record_reads(array(select id from ids)) r $$;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.admins(), 'false', 'staff on the workspace are not an owner or admin of the application''s client');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.admins(), 'true', 'its owner is');
reset role;

-- review-fix3.md m-2: one index on a job's key and when it was made
select is(array(select indexname::text from pg_indexes where schemaname = 'public' and tablename = 'grant_jobs' and indexdef like '%(dedupe_key, created_at)%'),
  array['grant_jobs_dedupe_created_idx'], 'the duplicate index is gone');

select * from finish();
rollback;
