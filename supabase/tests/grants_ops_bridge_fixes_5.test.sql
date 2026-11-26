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

-- Phase 5 bridges B4 and B6, fix round 5 (task-b456-fix-5-brief.md, ruling 1; review-fix4.md I-A; 20261125004800): whether a source still lists a grant is
-- each record's own fact, seen in the listing (grant_opportunities.source_seen_at, which the SAM.gov and California syncs mark once a page through
-- public.grant_opportunities_seen), against the start of the source's last successful run (grant_sources.last_run_started_at) and its listings with no
-- id (last_run_skipped). Fixtures (superuser; rolled back): agency 1: O owner of client F, with workspace Wx (Xylo Farms); one written application on
-- each live grant, every record last read five days ago unless named: SAM.gov's seen (listed at the last run), old (listed at an earlier run), never
-- (never listed) and fresh (read after the last run started), the portal's ca (never listed), Grants.gov's gg (which said it has no such record).

insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into companies (client_id, name) select id, 'Xylo Farms' from clients;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
insert into grant_workspaces (client_id, company_id, primary_contact_id) select k.client_id, k.id, c.id from companies k join contacts c on c.company_id = k.id;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, retrieved_at, last_verified_at)
  select v.k, v.g, 'live', 'https://api.example.gov', 'Rural grant ' || v.g, 'https://grants.gov/search-results-detail/' || v.g, v.s, 'h-' || v.g,
         now() - interval '5 days', now() - interval '5 days'
  from (values ('sam_listings', 'seen', 'active'), ('sam_listings', 'old', 'active'), ('sam_listings', 'never', 'active'), ('sam_listings', 'fresh', 'active'),
               ('ca_grants_portal', 'ca', 'active'), ('grants_gov', 'gg', 'posted')) v (k, g, s);
update grant_opportunities set retrieved_at = now() - interval '1 day' + interval '1 minute' where source_id = 'fresh';
update grant_opportunities set source_seen_at = now() - interval '1 day' where source_id in ('seen', 'gg');
update grant_opportunities set source_seen_at = now() - interval '2 days' where source_id = 'old';
update grant_opportunities set source_missing_at = now() - interval '2 days' where source_id = 'gg';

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

create function pg_temp.reads() returns text language sql as $$
  select coalesce(string_agg(i.name || ' ' || r.gone || ' ' || r.unread, ', ' order by i.name), '')
  from public.grant_record_reads(array(select id from ids)) r join ids i on i.id = r.application_id $$;

-- each source's last successful run started a day ago, with every listing's id read
update grant_sources set status = 'available', last_attempt_at = now() - interval '23 hours', last_success_at = now() - interval '23 hours',
  last_run_started_at = now() - interval '1 day', last_run_skipped = 0, approved_at = coalesce(approved_at, now()),
  approved_by = coalesce(approved_by, '11111111-1111-1111-1111-111111111111') where key in ('sam_listings', 'ca_grants_portal');

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.reads(), 'ca true false, fresh false false, gg true false, never true false, old true false, seen false true',
  'a record that run did not list is no longer listed, also one listed only before it started; one it listed but did not save could not be read; a record read after it started is neither');
reset role;

update grant_sources set last_run_skipped = 2 where key = 'sam_listings';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.reads(), 'ca true false, fresh false false, gg true false, never false true, old false true, seen false true',
  'a run with listings whose id it could not read leaves every record it did not list unread too, as any of them might be one');
reset role;

-- a run before this round marked nothing: nothing is known until the next run
update grant_sources set last_run_started_at = null, last_run_skipped = null where key in ('sam_listings', 'ca_grants_portal');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.reads(), 'ca false false, fresh false false, gg true false, never false false, old false false, seen false false',
  'a last run with no start recorded says neither; Grants.gov keeps its own answer');
reset role;

-- the run started before the record was last read (it saved it): neither, whatever was seen
update grant_sources set last_run_started_at = now() - interval '6 days', last_run_skipped = 0 where key = 'sam_listings';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.reads(), 'ca false false, fresh false false, gg true false, never false false, old false false, seen false false',
  'a run that started before the record''s last read says nothing of it');
reset role;

-- ---------------------------------------------------------------- the sync's mark, once a page

select is(array(select r || ' ' || has_function_privilege(r, 'public.grant_opportunities_seen(text, text[], timestamp with time zone)', 'execute')
                from unnest(array['anon', 'authenticated', 'service_role']) r order by r),
  array['anon false', 'authenticated false', 'service_role true'], 'only the worker marks a listing seen');
set local role service_role;
select grant_opportunities_seen('sam_listings', array['never', 'gg', 'nothing-like-it'], now());
reset role;
select is(array(select source_id || ' ' || coalesce((now() - source_seen_at)::text, 'null') from grant_opportunities where source_id in ('never', 'gg', 'ca') order by source_id),
  array['ca null', 'gg 1 day', 'never 00:00:00'], 'it marks the source''s records by their ids, never another source''s with the same id');
set local role service_role;
select grant_opportunities_seen('sam_listings', array['never'], now() - interval '3 days');
reset role;
select is((select source_seen_at from grant_opportunities where source_id = 'never'), now(), 'an older run never moves it back');
select col_is_unique('public', 'grant_opportunities', array['source_key', 'source_id'], 'one record per source id, which the mark finds by its unique index');
select is(array[has_column_privilege('service_role', 'public.grant_opportunities', 'source_seen_at', 'UPDATE'),
                has_column_privilege('authenticated', 'public.grant_opportunities', 'source_seen_at', 'UPDATE'),
                has_column_privilege('service_role', 'public.grant_sources', 'last_run_started_at', 'UPDATE'),
                has_column_privilege('authenticated', 'public.grant_sources', 'last_run_started_at', 'UPDATE')],
  array[false, false, true, false], 'the mark goes through its function only; the sync records its run''s start with its success');

-- what grant_record_reads gives now
select is(array(select p.parameter_name::text from information_schema.parameters p join information_schema.routines r on r.specific_name = p.specific_name
                where r.routine_schema = 'public' and r.routine_name = 'grant_record_reads' and p.parameter_mode = 'OUT' order by p.ordinal_position),
  array['application_id', 'read_after', 'asked_at', 'gone', 'unread', 'nameless', 'source_reading', 'source_read_at', 'caller_admin'],
  'its columns: unread in place of the per-source count (fix round 6, 20261125005000: nameless beside it)');
select is(array(select r || ' ' || has_function_privilege(r, 'public.grant_record_reads(bigint[])', 'execute') from unnest(array['anon', 'authenticated', 'service_role']) r order by r),
  array['anon false', 'authenticated true', 'service_role false'], 'members read it, as before');
select is((select count(*)::int from pg_proc where proname = 'grant_record_reads' and pronamespace = 'public'::regnamespace), 1, 'one function of that name');

select * from finish();
rollback;
