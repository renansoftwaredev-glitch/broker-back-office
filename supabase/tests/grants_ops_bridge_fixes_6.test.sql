begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(9);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 5 bridges B4 and B6, fix round 6 (task-b456-fix-6-brief.md, ruling 4; review-fix5.md m-3; 20261125004900): public.grant_opportunities_seen marks
-- only the two sources that list (SAM.gov and the California portal), at most a page of ids (SAM.gov's 1,000; the portal's 100). Fixtures (superuser;
-- rolled back): one SAM.gov record, f6-s1, and those of grant_record_reads below.

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
values ('sam_listings', 'f6-s1', 'live', 'https://api.sam.gov', 'Program f6-s1', 'https://sam.gov/fal/f6-s1/view', 'active', 'h-f6-s1');

set local role service_role;
select throws_ok($$select public.grant_opportunities_seen('grants_gov', array['f6-s1'], now())$$, '22023', null, 'another source''s key is refused');
select throws_ok($$select public.grant_opportunities_seen(null, array['f6-s1'], now())$$, '22023', null, 'and no key');
select throws_ok($$select public.grant_opportunities_seen('sam_listings', array(select 's' || n from generate_series(1, 1001) n), now())$$, '22023', null,
  'more than 1,000 ids is more than a page');
select lives_ok($$select public.grant_opportunities_seen('sam_listings', array(select 'f6-s' || n from generate_series(1, 1000) n), now());
                  select public.grant_opportunities_seen('ca_grants_portal', array['1'], now())$$, 'a page of each source is marked');
reset role;
select isnt((select source_seen_at from grant_opportunities where source_id = 'f6-s1'), null, 'the record on it is marked');

-- ---------------------------------------------------------------- grant_record_reads (20261125005000: rulings 6 and 7)
-- Fix round 6 (brief ruling 6): a record the last successful run did not list while it had listings without an id says how many (`nameless`), so the platform
-- team can see the reader's gap; ruling 7 (review-fix5.md m-4): a record seen only by a later run that failed reads unread, never no longer listed.
-- Fixtures: user U owner of agency A6, client F6, workspace W6, one written application on each SAM.gov record, each last read five days ago: f6-never (never
-- listed), f6-listed (listed by the last successful run, a day ago, not saved), f6-later (listed only by a run an hour ago that failed).
insert into auth.users (id) values ('f6f6f6f6-0000-4000-8000-000000000006');
insert into agencies (name) values ('agency-f6');
insert into agency_members (agency_id, user_id, role) select id, 'f6f6f6f6-0000-4000-8000-000000000006', 'owner' from agencies where name = 'agency-f6';
insert into clients (agency_id, name, pack_key) select id, 'F6', 'funding' from agencies where name = 'agency-f6';
insert into companies (client_id, name) select c.id, 'F6 Farms' from clients c join agencies a on a.id = c.agency_id where a.name = 'agency-f6';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c6' from companies where name = 'F6 Farms';
insert into grant_workspaces (client_id, company_id, primary_contact_id) select k.client_id, k.id, c.id from companies k join contacts c on c.company_id = k.id where k.name = 'F6 Farms';
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, retrieved_at, source_seen_at)
  select 'sam_listings', v.g, 'live', 'https://api.sam.gov', 'Program ' || v.g, 'https://sam.gov/fal/' || v.g || '/view', 'active', 'h-' || v.g, now() - interval '5 days', v.seen
  from (values ('f6-never', null::timestamptz), ('f6-listed', now() - interval '1 day'), ('f6-later', now() - interval '1 hour')) v (g, seen);
create temp table ids (name text, id bigint);
grant select on ids to authenticated;
with a as (
  insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'drafting', 'needs_verification' from grant_opportunities o, grant_workspaces w join companies k on k.id = w.company_id
  where k.name = 'F6 Farms' and o.source_id like 'f6-%' and o.source_id <> 'f6-s1'
  returning id, opportunity_id)
insert into ids select o.source_id, a.id from a join grant_opportunities o on o.id = a.opportunity_id;
create function pg_temp.reads() returns text language sql as $$
  select coalesce(string_agg(i.name || ' ' || r.gone || ' ' || r.unread || ' ' || coalesce(r.nameless::text, 'null'), ', ' order by i.name), '')
  from public.grant_record_reads(array(select id from ids)) r join ids i on i.id = r.application_id $$;
-- SAM.gov's last successful run started a day ago; a later run an hour ago failed (its start is not recorded)
update grant_sources set status = 'available', last_attempt_at = now() - interval '1 hour', last_success_at = now() - interval '23 hours',
  last_run_started_at = now() - interval '1 day', last_run_skipped = 0 where key = 'sam_listings';

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', 'f6f6f6f6-0000-4000-8000-000000000006', 'session_id', 'f6f6f6f6-0000-4000-8000-000000000006', 'aal', 'aal2')::text, true);
select is(pg_temp.reads(), 'f6-later false true null, f6-listed false true null, f6-never true false null',
  'a record seen only by a later run that failed reads unread, as one the last run listed and did not save; one it did not list is no longer listed');
reset role;

update grant_sources set last_run_skipped = 3 where key = 'sam_listings';
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', 'f6f6f6f6-0000-4000-8000-000000000006', 'session_id', 'f6f6f6f6-0000-4000-8000-000000000006', 'aal', 'aal2')::text, true);
select is(pg_temp.reads(), 'f6-later false true null, f6-listed false true null, f6-never false true 3',
  'one it did not list, while it had listings without an id, says how many; one it listed says none');
reset role;

select is(array(select p.parameter_name::text from information_schema.parameters p join information_schema.routines r on r.specific_name = p.specific_name
                where r.routine_schema = 'public' and r.routine_name = 'grant_record_reads' and p.parameter_mode = 'OUT' order by p.ordinal_position),
  array['application_id', 'read_after', 'asked_at', 'gone', 'unread', 'nameless', 'source_reading', 'source_read_at', 'caller_admin'], 'its columns: nameless beside unread');
select is(array(select r || ' ' || has_function_privilege(r, 'public.grant_record_reads(bigint[])', 'execute') from unnest(array['anon', 'authenticated', 'service_role']) r order by r),
  array['anon false', 'authenticated true', 'service_role false'], 'members read it, as before');

select * from finish();
rollback;
