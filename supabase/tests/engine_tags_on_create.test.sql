begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(19);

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

-- EN69 (Task 73, GoHighLevel parity): a contact CREATED with tags emits one contact.tag_added per tag after its contact.created, so a
-- "Tag added" workflow starts for a new contact that arrives tagged; imports and syncs (engine.bulk, an imported contact) emit nothing.
-- A workflow on both "Contact created" and "Tag added" follows its re-entry rule: after_end keeps one live run, queue keeps one pending
-- start, which starts as the trigger that queued it. Fixtures (superuser; rolled back at the end): M = owner of agency 1; client A
-- (back-dated one day) with workflows wa (after_end) and wq (queue), each on t_new0001 (contact.created) then t_vip0001 (tag vip).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone, created_at) select id, 'A', 'America/Chicago', now() - interval '1 day' from agencies;

create function pg_temp.def(p_reentry text) returns jsonb language sql as $$
  select jsonb_build_object('schema', 1,
    'triggers', '[{"id": "t_new0001", "kind": "contact.created", "params": {}}, {"id": "t_vip0001", "kind": "contact.tag_added", "params": {"tag": "vip"}}]'::jsonb,
    'settings', jsonb_build_object('reentry', p_reentry), 'goals', '[]'::jsonb,
    'nodes', '[{"id": "n_first1", "type": "action", "kind": "add_tag", "params": {"tag": "done"}}]'::jsonb);
$$;
create function pg_temp.wf(p_name text, p_def jsonb) returns bigint language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'A');
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, p_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, p_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, trigger_kinds = array['contact.created', 'contact.tag_added'] where id = v_w;
  return v_w;
end $$;
-- the events a contact's creation queued, as kind:tag in order
create function pg_temp.events_of(p_contact bigint) returns text[] language sql as $$
  select coalesce(array_agg(kind || coalesce(':' || (payload #>> '{match,tag}'), '') order by id), '{}')
  from private.automation_events where contact_id = p_contact
$$;

create temp table fx as
select (select id from clients where name = 'A') as a, null::bigint as wa, null::bigint as wq, null::bigint as c;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- what a new contact emits

insert into contacts (client_id, first_name, tags) select a, 'hand', '{vip,hot}' from fx;
select is(pg_temp.events_of((select id from contacts where first_name = 'hand')), array['contact.created', 'contact.tag_added:vip', 'contact.tag_added:hot'],
  'a contact made with two tags: contact.created, then one tag_added per tag, in the order of its tags');
select is((select array_agg(subject_type || ':' || (subject_id = contact_id) || ':' || source order by id) from private.automation_events
           where contact_id = (select id from contacts where first_name = 'hand') and kind = 'contact.tag_added'),
  array['contact:true:db', 'contact:true:db'], '... each about the contact, from the database');
insert into contacts (client_id, first_name, tags) select a, 'twice', '{vip,vip}' from fx;
select is(pg_temp.events_of((select id from contacts where first_name = 'twice')), array['contact.created', 'contact.tag_added:vip'], 'a tag listed twice is added once');
insert into contacts (client_id, first_name) select a, 'plain' from fx;
select is(pg_temp.events_of((select id from contacts where first_name = 'plain')), array['contact.created'], 'a contact with no tags emits contact.created only');

-- a member's own contact (the capture trigger is a definer: members cannot reach private)
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
insert into contacts (client_id, first_name, tags) select a, 'member', '{vip}' from fx;
reset role;
select is(pg_temp.events_of((select id from contacts where first_name = 'member')), array['contact.created', 'contact.tag_added:vip'], 'a member''s new tagged contact emits the same');

-- imports and syncs stay quiet (EN35)
create temp table imported as select * from import_contacts((select a from fx), '[{"first_name": "imported", "email": "imported@example.test", "tags": ["vip"]}]');
set local engine.bulk = off;  -- import_contacts turned it on for the rest of this transaction
select is((select tags from contacts where first_name = 'imported'), array['vip'], 'an imported contact keeps its tag');
select is(pg_temp.events_of((select contact_id from imported)), '{}'::text[], '... and its import emits nothing');
insert into contacts (client_id, first_name, tags, imported_at) select a, 'synced', '{vip}', now() from fx;
select is(pg_temp.events_of((select id from contacts where first_name = 'synced')), '{}'::text[], 'a contact written as imported emits nothing');
set local engine.bulk = on;
insert into contacts (client_id, first_name, tags) select a, 'bulk', '{vip}' from fx;
set local engine.bulk = off;
select is(pg_temp.events_of((select id from contacts where first_name = 'bulk')), '{}'::text[], 'nor does a contact made while engine.bulk is on');
select is((select count(*)::int from private.automation_events where kind = 'contact.tag_added' and payload #>> '{match,tag}' = 'vip'
           and contact_id in (select id from contacts where first_name in ('imported', 'synced', 'bulk'))), 0, 'no tag_added for any of them');

-- a tag added later still emits once, as before
update contacts set tags = tags || '{late}' where first_name = 'plain';
select is(pg_temp.events_of((select id from contacts where first_name = 'plain')), array['contact.created', 'contact.tag_added:late'], 'a tag added later emits as before');

-- ---------------------------------------------------------------- re-entry: a workflow on both triggers

update private.automation_events set processed_at = now() where processed_at is null;  -- the events above start nothing here
update fx set wa = pg_temp.wf('wa', pg_temp.def('after_end')), wq = pg_temp.wf('wq', pg_temp.def('queue'));
insert into contacts (client_id, first_name, tags) select a, 'new', '{vip}' from fx;
update fx set c = (select id from contacts where first_name = 'new');
select is((select count(*)::int from public.engine_match_events(50)), 2, 'a new tagged contact: its two events start two runs, one per workflow');
select is((select array_agg(status || ':' || trigger_id order by id) from enrollments where workflow_id = (select wa from fx)), array['active:t_new0001'],
  'after_end: one live run, started by Contact created (the first event)');
select is((select array_agg(reason_code) from enrollment_events where workflow_id = (select wa from fx) and kind = 'blocked'), array['REENTRY_LIVE'],
  '... the tag event is refused while it runs, and its history says why');
select is((select array_agg(status || ':' || trigger_id || ':' || reentry_pending order by id) from enrollments where workflow_id = (select wq from fx)),
  array['active:t_new0001:true'], 'queue: one live run, with one start pending');
select is((select reentry_trigger_id from enrollments where workflow_id = (select wq from fx)), 't_vip0001', '... which keeps the trigger that queued it');

-- the queued run starts when the first ends (engine_advance and engine_stop call engine_start_queued), started by Tag added
update enrollments set status = 'completed', ended_at = now() where workflow_id = (select wq from fx);
select private.engine_start_queued(e) from enrollments e where e.workflow_id = (select wq from fx);
select is((select array_agg(status || ':' || trigger_id order by id) from enrollments where workflow_id = (select wq from fx)),
  array['completed:t_new0001', 'active:t_vip0001'], 'the queued run starts as the trigger that queued it, so "workflow trigger is Tag added" holds there');
select is((select count(*)::int from enrollments where workflow_id = (select wq from fx) and status = 'active' and reentry_pending), 0, '... with no other start pending');

-- a queued start of an older run (before Task 73) keeps the first run's trigger
update enrollments set reentry_pending = true, reentry_trigger_id = null, status = 'completed', ended_at = now()
where workflow_id = (select wq from fx) and trigger_id = 't_vip0001';
select private.engine_start_queued(e) from enrollments e where e.workflow_id = (select wq from fx) and e.trigger_id = 't_vip0001';
select is((select trigger_id from enrollments where workflow_id = (select wq from fx) and status = 'active'), 't_vip0001',
  'a pending start with no trigger of its own takes the ended run''s');

select * from finish();
rollback;
