begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(68);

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

-- Fixtures (superuser; rolled back at the end).
-- M  = owner of agency 1 (an owner applies packs: a pack writes settings, which are owner/admin-only)   M2 = owner of agency 2
-- S  = staff of agency 1, assigned to B (staff cannot apply a pack)
-- Clients: A (agency 1, no tags), T (agency 1, tags vip + hot), B (agency 1, no pack), C (agency 2), W (agency 1: workflow templates)
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, tag_options)
  select a.id, v.n, v.t::text[]
  from agencies a
  join (values ('agency-1', 'A', '{}'), ('agency-1', 'T', '{vip,hot}'), ('agency-1', 'B', '{}'), ('agency-2', 'C', '{}'), ('agency-1', 'W', '{}'),
               ('agency-1', 'W2', '{}')) v (an, n, t)
    on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'B';

-- Two versions of one pack. v2 = v1 + a pipeline (service, between the two old ones) + a stage in the middle of an
-- existing pipeline (financing) + a field listed before the old ones (refrigerant_type). In array order every one of
-- them would tie with a row the client already has, so the tests show that new rows go after the existing ones.
-- v1 holds a duplicate tag, to check that tags are de-duplicated.
insert into packs (key, version, archetype, name, definition) values
  ('testpack', 1, 'job-estimate', 'Test pack', $json$
  {"pipelines": [
     {"key": "sales", "name": "Sales", "stages": [
       {"key": "new_lead", "name": "New Lead", "kind": "open"},
       {"key": "quoted", "name": "Quoted", "kind": "open"},
       {"key": "sold", "name": "Sold", "kind": "won"},
       {"key": "lost", "name": "Lost", "kind": "lost"}]},
     {"key": "memberships", "name": "Memberships", "stages": [
       {"key": "offered", "name": "Offered", "kind": "open"},
       {"key": "enrolled", "name": "Enrolled", "kind": "won"},
       {"key": "lapsed", "name": "Lapsed", "kind": "lost"}]}],
   "fields": [
     {"object": "contact", "key": "system_type", "label": "System type", "type": "dropdown", "options": ["furnace", "ac"], "required": true},
     {"object": "opportunity", "key": "install_date", "label": "Install date", "type": "date", "required": false}],
   "tags": ["vip", "emergency", "vip"],
   "segments": [
     {"key": "cold_leads", "name": "Cold leads", "filter": {"all": [{"field": "tags", "op": "contains", "value": "emergency"}]}}]}
  $json$::jsonb),
  ('testpack', 2, 'job-estimate', 'Test pack', $json$
  {"pipelines": [
     {"key": "sales", "name": "Sales", "stages": [
       {"key": "new_lead", "name": "New Lead", "kind": "open"},
       {"key": "quoted", "name": "Quoted", "kind": "open"},
       {"key": "financing", "name": "Financing", "kind": "open"},
       {"key": "sold", "name": "Sold", "kind": "won"},
       {"key": "lost", "name": "Lost", "kind": "lost"}]},
     {"key": "service", "name": "Service", "stages": [
       {"key": "booked", "name": "Booked", "kind": "open"},
       {"key": "done", "name": "Done", "kind": "won"},
       {"key": "cancelled", "name": "Cancelled", "kind": "lost"}]},
     {"key": "memberships", "name": "Memberships", "stages": [
       {"key": "offered", "name": "Offered", "kind": "open"},
       {"key": "enrolled", "name": "Enrolled", "kind": "won"},
       {"key": "lapsed", "name": "Lapsed", "kind": "lost"}]}],
   "fields": [
     {"object": "contact", "key": "refrigerant_type", "label": "Refrigerant type", "type": "text", "required": false},
     {"object": "contact", "key": "system_type", "label": "System type", "type": "dropdown", "options": ["furnace", "ac"], "required": true},
     {"object": "opportunity", "key": "install_date", "label": "Install date", "type": "date", "required": false}],
   "tags": ["vip", "emergency", "vip"],
   "segments": [
     {"key": "cold_leads", "name": "Cold leads", "filter": {"all": [{"field": "tags", "op": "contains", "value": "emergency"}]}}]}
  $json$::jsonb),
  ('otherpack', 1, 'job-estimate', 'Other pack', '{}');

-- Workflow templates (engine Task 17). checkpack v1: speed_to_lead (a new lead, then an email) and daily_check (every day at 07:00, a
-- task). v2 adds tag_check (a text, then an email) and renames speed_to_lead, which a client that has it keeps as it is (ruling 19). Each
-- template's needs are what loadAllPacks fills in (neededConnectors). W2 has sending settings: Microsoft for email, Telnyx for texts.
create function pg_temp.template(p_name text, p_trigger jsonb, p_subject text, p_sends text[] default '{}', p_needs jsonb default '[]')
returns jsonb language sql as $$
  select jsonb_build_object('name', p_name, 'needs', p_needs, 'definition', jsonb_build_object(
    'schema', 1, 'triggers', jsonb_build_array(p_trigger),
    'settings', jsonb_build_object('subject', p_subject, 'reentry', 'after_end', 'stop_on_reply', false, 'pause_on_closed_days', false),
    'goals', '[]'::jsonb,
    'nodes', coalesce((select jsonb_agg(jsonb_build_object('id', 'n_send000' || o, 'type', 'action', 'kind', k, 'purpose', 'transactional',
                                                           'params', case k when 'send_sms' then '{"body": "Hi"}'::jsonb
                                                                            else '{"subject": "Hi", "body": "Hi"}'::jsonb end) order by o)
                       from unnest(p_sends) with ordinality u (k, o)),
                      '[{"id": "n_task0001", "type": "action", "kind": "create_task", "params": {"title": "Look"}}]'::jsonb)))
$$;
insert into packs (key, version, archetype, name, definition)
  select 'checkpack', v.version, 'job-estimate', 'Check pack', jsonb_build_object(
    'pipelines', '[{"key": "sales", "name": "Sales", "stages": [{"key": "new", "name": "New", "kind": "open"},
                   {"key": "won", "name": "Won", "kind": "won"}, {"key": "lost", "name": "Lost", "kind": "lost"}]}]'::jsonb,
    'workflows', v.workflows)
  from (values
    (1, jsonb_build_object(
          'speed_to_lead', pg_temp.template('Speed to lead', '{"id": "t_lead01", "kind": "lead.received", "params": {}}', 'contact',
                                            '{send_email}', '["webhooks", "email_provider"]'),
          'daily_check', pg_temp.template('Daily check', '{"id": "t_daily01", "kind": "schedule", "params": {"daily_at": "07:00"}}', 'client'))),
    (2, jsonb_build_object(
          'speed_to_lead', pg_temp.template('Speed to lead, renamed', '{"id": "t_lead01", "kind": "lead.received", "params": {}}', 'contact',
                                            '{send_email}', '["webhooks", "email_provider"]'),
          'daily_check', pg_temp.template('Daily check', '{"id": "t_daily01", "kind": "schedule", "params": {"daily_at": "07:00"}}', 'client'),
          'tag_check', pg_temp.template('Tag check', '{"id": "t_tag0001", "kind": "contact.tag_added", "params": {}}', 'contact',
                                        '{send_sms,send_email}', '["sms_provider", "email_provider"]')))) v (version, workflows);
insert into messaging_settings (client_id, email_provider, sms_provider) select id, 'microsoft', 'telnyx' from clients where name = 'W2';

create temp table fx as
select
  (select id from agencies where name = 'agency-1') as agency1,
  (select id from agencies where name = 'agency-2') as agency2,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'T') as t,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'W') as tw,
  (select id from clients where name = 'W2') as tw2;
grant select on fx to authenticated;
create temp table created (id bigint);
grant select, insert on created to authenticated;

-- ---------------------------------------------------------------- member M (owner, MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is(
  (select apply_pack(a, 'testpack', 1) from fx),
  '{"pipelines": 2, "stages": 7, "fields": 2, "segments": 1, "tags": 2}'::jsonb,
  'first apply adds everything and counts only added rows');
select is(
  (select array_agg(key || ':' || position order by position) from pipelines where client_id = (select a from fx)),
  array['sales:0', 'memberships:1'], 'pipelines keep the pack order');
select is(
  (select array_agg(s.key || ':' || s.kind || ':' || s.position order by s.position)
   from pipeline_stages s join pipelines p on p.id = s.pipeline_id
   where s.client_id = (select a from fx) and p.key = 'sales'),
  array['new_lead:open:0', 'quoted:open:1', 'sold:won:2', 'lost:lost:3'], 'stages keep kind and pack order');
select is(
  (select jsonb_agg(to_jsonb(f) order by position)
   from (select object, key, label, type, options, required, position
         from field_definitions where client_id = (select a from fx)) f),
  '[{"object": "contact", "key": "system_type", "label": "System type", "type": "dropdown", "options": ["furnace", "ac"], "required": true, "position": 0},
    {"object": "opportunity", "key": "install_date", "label": "Install date", "type": "date", "options": null, "required": false, "position": 1}]'::jsonb,
  'fields copy every attribute');
select is(
  (select to_jsonb(s) - 'id' - 'client_id' - 'created_at' - 'updated_at' from segments s where client_id = (select a from fx)),
  '{"key": "cold_leads", "name": "Cold leads", "filter": {"all": [{"field": "tags", "op": "contains", "value": "emergency"}]}}'::jsonb,
  'segments copy key, name and filter');
select is(
  (select array[pack_key, pack_version::text] || tag_options from clients where id = (select a from fx)),
  array['testpack', '1', 'vip', 'emergency'], 'client records the pack and gets the tags once each');

-- re-apply never renames, never duplicates
update pipeline_stages set name = 'Renamed' where client_id = (select a from fx) and key = 'new_lead';
update field_definitions set label = 'Relabelled' where client_id = (select a from fx) and key = 'system_type';
select is(
  (select apply_pack(a, 'testpack', 1) from fx),
  '{"pipelines": 0, "stages": 0, "fields": 0, "segments": 0, "tags": 0}'::jsonb,
  're-apply adds nothing');
select is(
  (select name from pipeline_stages where client_id = (select a from fx) and key = 'new_lead'),
  'Renamed', 're-apply never renames a stage');
select is(
  (select label from field_definitions where client_id = (select a from fx) and key = 'system_type'),
  'Relabelled', 're-apply never relabels a field');

-- a newer version adds only what is missing, after what the client already has
select is(
  (select apply_pack(a, 'testpack', 2) from fx),
  '{"pipelines": 1, "stages": 4, "fields": 1, "segments": 0, "tags": 0}'::jsonb,
  'newer version adds only the missing pipeline, stages and field');
select is(
  (select array_agg(key || ':' || position order by position, id) from pipelines where client_id = (select a from fx)),
  array['sales:0', 'memberships:1', 'service:2'], 'a new pipeline goes after the existing ones');
select is(
  (select array_agg(s.key || ':' || s.position order by s.position, s.id)
   from pipeline_stages s join pipelines p on p.id = s.pipeline_id
   where s.client_id = (select a from fx) and p.key = 'sales'),
  array['new_lead:0', 'quoted:1', 'sold:2', 'lost:3', 'financing:4'],
  'a new stage goes after the existing stages of its pipeline');
select is(
  (select array_agg(s.key || ':' || s.position order by s.position, s.id)
   from pipeline_stages s join pipelines p on p.id = s.pipeline_id
   where s.client_id = (select a from fx) and p.key = 'service'),
  array['booked:0', 'done:1', 'cancelled:2'], 'the stages of a new pipeline keep the pack order');
select is(
  (select array_agg(key || ':' || position order by position, id)
   from field_definitions where client_id = (select a from fx) and object = 'contact'),
  array['system_type:0', 'refrigerant_type:1'], 'a new field goes after the existing fields of its object');
select is(
  (select array_agg(key || ':' || position order by position, id)
   from field_definitions where client_id = (select a from fx) and object = 'opportunity'),
  array['install_date:1'], 'existing fields keep their position');
select is(
  (select pack_version from clients where id = (select a from fx)), 2, 'client moves to the new pack version');

-- an older version never lowers the pack version
select is(
  (select apply_pack(a, 'testpack', 1) from fx),
  '{"pipelines": 0, "stages": 0, "fields": 0, "segments": 0, "tags": 0}'::jsonb,
  're-applying v1 after v2 adds nothing');
select is(
  (select pack_version from clients where id = (select a from fx)), 2, 're-applying v1 keeps pack version 2');

-- tags union with the ones the client already has
select is(
  (select (apply_pack(t, 'testpack', 1) ->> 'tags')::int from fx), 1, 'only the missing tag is counted');
select is(
  (select tag_options from clients where id = (select t from fx)),
  array['vip', 'hot', 'emergency'], 'tags are appended without duplicates');

-- errors
select throws_ok(
  $$select apply_pack((select a from fx), 'nope', 1)$$, 'P0001', 'pack not found', 'unknown pack key raises');
select throws_ok(
  $$select apply_pack((select a from fx), 'testpack', 9)$$, 'P0001', 'pack not found', 'unknown pack version raises');
select throws_ok(
  $$select apply_pack((select a from fx), 'otherpack', 1)$$, 'P0001', 'client already uses pack testpack',
  'a client that uses one pack cannot take another');
select is(
  (select pack_key from clients where id = (select a from fx)), 'testpack', 'the refused pack leaves the client as it was');
select throws_ok(
  $$select apply_pack((select c from fx), 'testpack', 1)$$, 'P0001', 'client not found',
  'a client of another agency is not found');
select is(
  (select count(*) from pipelines where client_id = (select c from fx)), 0::bigint,
  'nothing was written for the other agency''s client');

-- ---------------------------------------------------------------- workflow templates (engine Task 17)

select is(
  (select apply_pack(tw, 'checkpack', 1) from fx),
  '{"pipelines": 1, "stages": 3, "fields": 0, "segments": 0, "tags": 0}'::jsonb, 'a pack with templates still counts only the settings rows it adds');
select is(
  (select array_agg(row(w.key, w.enabled, v.version)::text order by w.key)
   from workflows w join workflow_versions v on v.id = w.current_version_id where w.client_id = (select tw from fx)),
  array['(daily_check,f,1)', '(speed_to_lead,f,1)'], 'apply_pack installs each template as published version 1, switched off');
select is(
  (select v.definition from workflows w join workflow_versions v on v.id = w.current_version_id where w.client_id = (select tw from fx) and w.key = 'speed_to_lead'),
  (select definition #> '{workflows,speed_to_lead,definition}' from packs where key = 'checkpack' and version = 1), 'the version is the pack''s definition');
select is(
  (select array_agg(row(w.name, w.draft = v.definition, v.needs, v.published_by, w.trigger_kinds, w.next_fire_at is null)::text order by w.key)
   from workflows w join workflow_versions v on v.id = w.current_version_id where w.client_id = (select tw from fx)),
  array['("Daily check",t,{},11111111-1111-1111-1111-111111111111,{schedule},f)',
        '("Speed to lead",t,{google},11111111-1111-1111-1111-111111111111,{lead.received},t)'],
  'each has the pack''s name, a draft equal to its version, the providers a publish records (no sending settings: Google for email), its trigger kinds, and a next fire only for the schedule');

-- a re-apply never adds a second copy and never renames; a newer version adds only the template the client lacks
update workflows set name = 'Mine now' where client_id = (select tw from fx) and key = 'speed_to_lead';
select lives_ok($$select apply_pack((select tw from fx), 'checkpack', 1)$$, 're-applying a pack with templates works');
select is((select count(*) from workflows where client_id = (select tw from fx)), 2::bigint, 'a re-apply adds no second copy');
select lives_ok($$select apply_pack((select tw from fx), 'checkpack', 2)$$, 'the newer version applies');
select is(
  (select array_agg(row(w.key, w.name, v.version)::text order by w.key)
   from workflows w join workflow_versions v on v.id = w.current_version_id where w.client_id = (select tw from fx)),
  array['(daily_check,"Daily check",1)', '(speed_to_lead,"Mine now",1)', '(tag_check,"Tag check",1)'],
  'the newer version adds only the template the client lacks; the client''s own copy keeps its name and version');
select is(
  (select count(*) from audit_log where client_id = (select tw from fx) and action = 'workflow.published' and actor_user_id = '11111111-1111-1111-1111-111111111111'),
  3::bigint, 'each installed template is audited as published, by the member who applied the pack');

-- EN63: the providers come from the client's sending settings as a publish's do (connectionProviders; tests/unit/automation/needs.test.ts
-- pins the same cases in TypeScript)
select is(
  (select needs from workflows w join workflow_versions v on v.id = w.current_version_id where w.client_id = (select tw from fx) and w.key = 'tag_check'),
  array['google', 'twilio'], 'with no sending settings, email needs Google and texts need Twilio');
select lives_ok($$select apply_pack((select tw2 from fx), 'checkpack', 2)$$, 'a client with sending settings takes the pack');
select is(
  (select array_agg(w.key || ':' || v.needs::text order by w.key) from workflows w join workflow_versions v on v.id = w.current_version_id
   where w.client_id = (select tw2 from fx)),
  array['daily_check:{}', 'speed_to_lead:{microsoft}', 'tag_check:{microsoft,telnyx}'], 'its settings name the providers: Microsoft for email, Telnyx for texts');

-- switched on, a template whose needed connection stops working raises the broken-connection reason (Task 16)
select lives_ok($$select workflow_set_enabled((select id from workflows where client_id = (select tw from fx) and key = 'speed_to_lead'), true)$$,
  'an owner switches the installed Speed to lead on');
reset role;
insert into connections (client_id, provider, status) select tw, 'google', 'invalid' from fx;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is((select array_agg(reason || ':' || provider) from workflow_problems((select tw from fx)) where reason = 'connection'), array['connection:google'],
  'Google stopped working and the template that is on needs it: the workflow list and HQ name it');

-- read as the superuser: members cannot call private.next_fire
reset role;
select is(
  (select next_fire_at from workflows where client_id = (select tw from fx) and key = 'daily_check'),
  (select private.next_fire('{"daily_at": "07:00"}', c.timezone, now()) from clients c where c.id = (select tw from fx)),
  'the schedule''s next fire is its next 07:00 in the client''s zone');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

-- ---------------------------------------------------------------- create_client_with_pack
select lives_ok(
  $$insert into created select create_client_with_pack(
      (select agency1 from fx), 'Created', 'America/Chicago',
      '{"name": "Main office", "address": "1 Main St", "phone": "+15125550100"}', 'testpack', 1)$$,
  'create_client_with_pack returns an id');
select is(
  (select id from created), (select id from clients where name = 'Created'), 'the returned id is the new client');
select is(
  (select array[agency_id::text, timezone, pack_key, pack_version::text] from clients where name = 'Created'),
  (select array[agency1::text, 'America/Chicago', 'testpack', '1'] from fx), 'client has its agency, timezone and pack');
select is(
  (select count(*) from pipelines p join clients c on c.id = p.client_id where c.name = 'Created'),
  2::bigint, 'the new client has the pack''s pipelines');
select is(
  (select array[l.name, l.address, l.phone] from locations l join clients c on c.id = l.client_id where c.name = 'Created'),
  array['Main office', '1 Main St', '+15125550100'], 'the new client has its first location');

select throws_ok(
  $$select create_client_with_pack((select agency1 from fx), 'Ghost', 'UTC', '{"name": "HQ"}', 'nope', 1)$$,
  'P0001', 'pack not found', 'a bad pack key raises');
select is(
  (select count(*) from clients where name = 'Ghost'), 0::bigint, 'a bad pack key leaves no client behind');
select throws_ok(
  $$select create_client_with_pack((select agency1 from fx), 'BadPhone', 'UTC', '{"name": "HQ", "phone": "555"}', 'testpack', 1)$$,
  '23514', 'new row for relation "locations" violates check constraint "locations_phone_check"',
  'a bad location phone raises');
select is(
  (select count(*) from clients where name = 'BadPhone'), 0::bigint, 'a bad location leaves no client behind');
select throws_ok(
  $$select create_client_with_pack((select agency1 from fx), 'NoLocation', 'UTC', '{}', 'testpack', 1)$$,
  '23502', 'null value in column "name" of relation "locations" violates not-null constraint',
  'a location without a name raises');
select throws_ok(
  $$select create_client_with_pack((select agency2 from fx), 'Intruder', 'UTC', '{"name": "HQ"}', 'testpack', 1)$$,
  '42501', 'new row violates row-level security policy for table "clients"', 'cannot create a client in another agency');

-- ---------------------------------------------------------------- staff S (assigned to B, MFA done)
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

-- apply_pack locks the client row first (select ... for update), which needs the clients update policy (owner/admin-only), so
-- staff are refused there, before any settings write, with the function's own "client not found".
select throws_ok(
  $$select apply_pack((select b from fx), 'testpack', 1)$$, 'P0001', 'client not found',
  'staff cannot apply a pack: the client lock is refused before any settings write');

-- without MFA nothing works
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;

select throws_ok(
  $$select apply_pack((select a from fx), 'testpack', 1)$$, 'P0001', 'client not found', 'apply_pack needs MFA');
select throws_ok(
  $$select create_client_with_pack((select agency1 from fx), 'NoMfa', 'UTC', '{"name": "HQ"}', 'testpack', 1)$$,
  '42501', 'new row violates row-level security policy for table "clients"', 'create_client_with_pack needs MFA');

-- ---------------------------------------------------------------- Task R5a-1: the pack's services and its "Book a visit" calendar
reset role;
insert into packs (key, version, archetype, name, definition) values
  ('servicepack', 1, 'job-estimate', 'Service pack',
   '{"pipelines": [], "services": [{"name": "Diagnostic visit", "duration_min": 60}, {"name": "Install estimate", "duration_min": 45}]}'),
  ('servicepack', 2, 'job-estimate', 'Service pack',
   '{"pipelines": [], "services": [{"name": "Diagnostic visit", "duration_min": 90}, {"name": "Tune-up", "duration_min": 90}]}');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$insert into created select create_client_with_pack((select agency1 from fx), 'Serviced', 'America/Chicago', '{"name": "Shop"}', 'servicepack', 1)$$,
  'a new client takes a pack with services');
select is((select array_agg(s.name || ':' || s.duration_min || ':' || s.sort || ':' || coalesce(s.price_cents::text, 'no price') order by s.sort)
           from services s join clients c on c.id = s.client_id where c.name = 'Serviced'),
  array['Diagnostic visit:60:0:no price', 'Install estimate:45:1:no price'], 'its services, in the pack''s order, with no price (the owner sets it)');
select is((select array_agg(k.name || ':' || k.slug || ':' || k.type || ':' || k.duration_min) from calendars k join clients c on c.id = k.client_id where c.name = 'Serviced'),
  array['Book a visit:book-a-visit:service_menu:60'], 'and one service-menu calendar "Book a visit" offering them');
select lives_ok($$select apply_pack((select id from clients where name = 'Serviced'), 'servicepack', 2)$$, 'the next version applies');
select is((select array_agg(s.name || ':' || s.duration_min order by s.sort, s.name) from services s join clients c on c.id = s.client_id where c.name = 'Serviced'),
  array['Diagnostic visit:60', 'Install estimate:45', 'Tune-up:90'], 'only the services it lacks by name are added; the client''s own stay as they are');
select is((select count(*) from calendars k join clients c on c.id = k.client_id where c.name = 'Serviced'), 1::bigint, 'still one "Book a visit"');
select lives_ok($$select apply_pack_services((select id from clients where name = 'A'), 'servicepack', 1)$$,
  'a direct call for a pack that is not the client''s');
select is((select count(*) from services where client_id = (select a from fx)), 0::bigint, 'adds nothing');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select apply_pack_services((select b from fx), 'servicepack', 1)$$, 'CR007', null, 'staff cannot seed services');

-- ---------------------------------------------------------------- catalog guards
reset role;

select is(
  (select array_agg(has_function_privilege(r.role, f.sig, 'execute') order by f.sig, r.role)
   from (values ('public.apply_pack(bigint, text, integer)'),
                ('public.create_client_with_pack(bigint, text, text, jsonb, text, integer)')) f (sig)
   cross join (values ('anon'), ('authenticated')) r (role)),
  array[false, true, false, true], 'both functions are executable by authenticated only');
-- create_client_with_pack reads the new id with currval: authenticated may select the sequence, never draw from it
select is(
  (select array[has_sequence_privilege('authenticated', 'public.clients_id_seq', 'select'),
                has_sequence_privilege('authenticated', 'public.clients_id_seq', 'usage'),
                has_sequence_privilege('authenticated', 'public.clients_id_seq', 'update'),
                has_sequence_privilege('anon', 'public.clients_id_seq', 'select'),
                has_sequence_privilege('anon', 'public.clients_id_seq', 'usage'),
                has_sequence_privilege('anon', 'public.clients_id_seq', 'update')]),
  array[true, false, false, false, false, false], 'authenticated can only select clients_id_seq; anon has no access');
create table public.zz_sequence_probe (id int generated always as identity);
select is(
  (select array[has_sequence_privilege('anon', 'public.zz_sequence_probe_id_seq', 'update'),
                has_sequence_privilege('authenticated', 'public.zz_sequence_probe_id_seq', 'update'),
                has_sequence_privilege('authenticated', 'public.zz_sequence_probe_id_seq', 'usage'),
                has_sequence_privilege('authenticated', 'public.zz_sequence_probe_id_seq', 'select')]),
  array[false, false, false, false], 'new sequences start closed for API roles');
select is(
  (select count(*) from pg_proc
   where oid in ('public.apply_pack(bigint, text, integer)'::regprocedure,
                 'public.create_client_with_pack(bigint, text, text, jsonb, text, integer)'::regprocedure)
     and (prosecdef or proconfig is null or not proconfig @> array['search_path=""'])),
  0::bigint, 'both functions are security invoker with an empty search_path');

select * from finish();
rollback;
