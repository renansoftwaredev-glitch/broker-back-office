begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(17);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- import_contacts after merging main's refactor pass (merge-main-3): one body holds both sides' changes. main's
-- 20261011050729_perf_contacts_email_key.sql matches a row's email on the stored, indexed contacts.email_key; the engine's
-- 20261011050739_engine_events.sql turns engine.bulk on first, so an import (a CSV of up to 500 rows, or a GoHighLevel import of
-- thousands, GHL row A18) starts no runs. Fixtures (superuser; rolled back at the end): U = owner of agency 1; client A (back-dated
-- one day) with three published, enabled workflows, wc (contact.created), wt (tag vip) and wv (tag csv, the tag the CSV import adds);
-- 2,500 contacts with mixed-case emails, made with engine.bulk on so they start nothing.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies a;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, 'A', 'America/Chicago', now() - interval '1 day' from agencies a;

set local engine.bulk = on;
insert into contacts (client_id, first_name, email)
  select c.id, 'old' || g, 'Person' || g || '@Example.COM' from clients c cross join generate_series(1, 2500) g;
set local engine.bulk = off;

create function pg_temp.wf(p_name text, p_trigger jsonb) returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'A');
  v_def jsonb := jsonb_build_object('schema', 1, 'triggers', jsonb_build_array(p_trigger), 'settings', '{}'::jsonb, 'goals', '[]'::jsonb,
                                    'nodes', '[{"id": "n_first1", "type": "action", "kind": "add_tag", "params": {"tag": "done"}},
                                               {"id": "n_second", "type": "exit"}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, trigger_kinds = array[p_trigger ->> 'kind'] where id = v_w;
  return v_w;
end $$;
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- the plan of import_contacts' email lookup, run as the current role (so under row-level security), as query_speed.test.sql reads it
create function pg_temp.explain_lookup(p_client_id bigint, p_email text) returns setof text language plpgsql as $$
begin
  return query execute format('explain (costs off) select c.id from public.contacts c where c.client_id = %s and c.email_key = lower(%L) order by c.id limit 1',
                              p_client_id, p_email);
end $$;

create temp table fx as
select (select id from clients where name = 'A') as a,
       pg_temp.wf('wc', '{"id": "t_created1", "kind": "contact.created", "params": {}}') as wc,
       pg_temp.wf('wt', '{"id": "t_tagvip1", "kind": "contact.tag_added", "params": {"tag": "vip"}}') as wt,
       pg_temp.wf('wv', '{"id": "t_tagcsv1", "kind": "contact.tag_added", "params": {"tag": "csv"}}') as wv;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- the one body

select ok(
  pg_get_functiondef('public.import_contacts(bigint, jsonb, boolean)'::regprocedure) ~ 'perform set_config\(''engine\.bulk'', ''on'', true\);'
    and pg_get_functiondef('public.import_contacts(bigint, jsonb, boolean)'::regprocedure) ~ 'c\.email_key = lower\(v_email\)'
    and pg_get_functiondef('public.import_contacts(bigint, jsonb, boolean)'::regprocedure) !~ 'lower\(c\.email\)',
  'import_contacts turns engine.bulk on and matches email on email_key (both sides of the merge)');
select ok(
  (select not p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.import_contacts(bigint, jsonb, boolean)'::regprocedure),
  'import_contacts stays security invoker with an empty search_path');
select ok(
  has_function_privilege('authenticated', 'public.import_contacts(bigint, jsonb, boolean)', 'execute')
    and has_function_privilege('service_role', 'public.import_contacts(bigint, jsonb, boolean)', 'execute')
    and not has_function_privilege('anon', 'public.import_contacts(bigint, jsonb, boolean)', 'execute'),
  'import_contacts grants restated: authenticated and service_role, not anon');
select ok(
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'import_contacts' and p.oid <> 'public.import_contacts(bigint, jsonb, boolean)'::regprocedure),
  'one import_contacts, no stray overload');

-- ---------------------------------------------------------------- the control: the same writes made by hand do start runs

insert into contacts (client_id, first_name, tags) select a, 'hand', '{vip}' from fx;
select is(
  array(select e.kind from private.automation_events e where e.contact_id = (select id from contacts where first_name = 'hand') order by e.id),
  array['contact.created', 'contact.tag_added'],
  'control: a contact made by hand with a tag emits contact.created and contact.tag_added');
delete from private.automation_events;
delete from contacts where first_name = 'hand';

-- ---------------------------------------------------------------- a GoHighLevel-style import of 5,000 rows (service role, fill-only)

-- 2,500 rows match a stored contact by email (other case, padded) and add the tag vip; 2,500 make new contacts tagged vip
set local role service_role;
create temp table ghl as
select * from import_contacts((select a from fx), (
  select jsonb_agg(case
    when g <= 2500 then jsonb_build_object('email', '  person' || g || '@example.com ', 'tags', jsonb_build_array('vip'))
    else jsonb_build_object('first_name', 'new' || g, 'email', 'new' || g || '@example.com', 'tags', jsonb_build_array('vip'))
  end order by g)
  from generate_series(1, 5000) g), true);
reset role;
set local engine.bulk = off;  -- import_contacts turned it on for the rest of this transaction

select is((select count(*) from ghl), 5000::bigint, 'the import answers every row');
select is((select count(*) from ghl r join contacts c on c.id = r.contact_id where not r.created and c.first_name like 'old%' and c.email = 'Person' || r.idx || '@Example.COM'),
  2500::bigint, '2,500 rows matched their stored contact by email, whatever its case and spacing');
select is((select count(*) from ghl where created), 2500::bigint, '2,500 rows made new contacts');
select is((select count(*) from contacts c where c.client_id = (select a from fx) and 'vip' = any (c.tags)), 5000::bigint, 'every contact has the tag vip');
select is((select count(*) from private.automation_events), 0::bigint, 'the import queued no event (engine.bulk on)');
select is((select count(*) from public.engine_match_events(1000)), 0::bigint, 'the matcher finds nothing to start');
select is((select count(*) from enrollments where client_id = (select a from fx)), 0::bigint, 'the import started no run');

-- ---------------------------------------------------------------- a CSV import (the owner, under row-level security)

analyze public.contacts;
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
create temp table csv as
select * from import_contacts((select a from fx), (
  select jsonb_agg(jsonb_build_object('email', 'NEW' || g || '@EXAMPLE.COM', 'tags', jsonb_build_array('csv')) order by g)
  from generate_series(2501, 3000) g));
select is((select count(*) from csv where not created), 500::bigint, 'a 500-row CSV import as the owner matches the contacts the import made');
select matches(
  (select string_agg(p, E'\n') from pg_temp.explain_lookup((select a from fx), 'Person7@example.COM') p),
  'contacts_email_key_idx',
  'under row-level security the email lookup reads the email_key index');
reset role;
set local engine.bulk = off;

select is((select count(*) from private.automation_events), 0::bigint, 'the CSV import queued no event either');
-- wv watches the tag every CSV row adds: had the import queued its 500 tag events, the matcher would start runs here
select is((select count(*) from public.engine_match_events(1000)), 0::bigint, 'the matcher finds nothing to start after the CSV import');
select is((select count(*) from enrollments where client_id = (select a from fx)), 0::bigint, 'and started no run, though a workflow watches its tag');

select * from finish();
rollback;
