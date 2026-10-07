begin;
create extension if not exists pgtap with schema extensions;
select plan(33);

-- Fixtures (superuser; rolled back at the end).
-- M  = staff of agency 1 (a non-admin must be able to apply packs)   M2 = owner of agency 2
-- Clients: A (agency 1, no tags), T (agency 1, tags vip + hot), C (agency 2)
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, tag_options)
  select a.id, v.n, v.t::text[]
  from agencies a
  join (values ('agency-1', 'A', '{}'), ('agency-1', 'T', '{vip,hot}'), ('agency-2', 'C', '{}')) v (an, n, t) on v.an = a.name;

-- Two versions of one pack. v2 = v1 + one field (refrigerant_type) + one stage in an existing pipeline.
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
     {"key": "memberships", "name": "Memberships", "stages": [
       {"key": "offered", "name": "Offered", "kind": "open"},
       {"key": "enrolled", "name": "Enrolled", "kind": "won"},
       {"key": "lapsed", "name": "Lapsed", "kind": "lost"}]}],
   "fields": [
     {"object": "contact", "key": "system_type", "label": "System type", "type": "dropdown", "options": ["furnace", "ac"], "required": true},
     {"object": "opportunity", "key": "install_date", "label": "Install date", "type": "date", "required": false},
     {"object": "contact", "key": "refrigerant_type", "label": "Refrigerant type", "type": "text", "required": false}],
   "tags": ["vip", "emergency", "vip"],
   "segments": [
     {"key": "cold_leads", "name": "Cold leads", "filter": {"all": [{"field": "tags", "op": "contains", "value": "emergency"}]}}]}
  $json$::jsonb);

create temp table fx as
select
  (select id from agencies where name = 'agency-1') as agency1,
  (select id from agencies where name = 'agency-2') as agency2,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'T') as t,
  (select id from clients where name = 'C') as c;
grant select on fx to authenticated;
create temp table created (id bigint);
grant select, insert on created to authenticated;

-- ---------------------------------------------------------------- member M (staff, MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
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

-- a newer version adds only what is missing
select is(
  (select apply_pack(a, 'testpack', 2) from fx),
  '{"pipelines": 0, "stages": 1, "fields": 1, "segments": 0, "tags": 0}'::jsonb,
  'newer version adds only the missing field and stage');
select is(
  (select array_agg(s.key order by s.position) from pipeline_stages s join pipelines p on p.id = s.pipeline_id
   where s.client_id = (select a from fx) and p.key = 'sales' and s.key = 'financing'),
  array['financing'], 'the new stage joins the existing pipeline');
select is(
  (select pack_version from clients where id = (select a from fx)), 2, 'client moves to the new pack version');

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
  $$select apply_pack((select c from fx), 'testpack', 1)$$, 'P0001', 'client not found',
  'a client of another agency is not found');
select is(
  (select count(*) from pipelines where client_id = (select c from fx)), 0::bigint,
  'nothing was written for the other agency''s client');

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
  '23514', null, 'a bad location phone raises');
select is(
  (select count(*) from clients where name = 'BadPhone'), 0::bigint, 'a bad location leaves no client behind');
select throws_ok(
  $$select create_client_with_pack((select agency1 from fx), 'NoLocation', 'UTC', '{}', 'testpack', 1)$$,
  '23502', null, 'a location without a name raises');
select throws_ok(
  $$select create_client_with_pack((select agency2 from fx), 'Intruder', 'UTC', '{"name": "HQ"}', 'testpack', 1)$$,
  '42501', null, 'cannot create a client in another agency');

-- without MFA nothing works
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;

select throws_ok(
  $$select apply_pack((select a from fx), 'testpack', 1)$$, 'P0001', 'client not found', 'apply_pack needs MFA');
select throws_ok(
  $$select create_client_with_pack((select agency1 from fx), 'NoMfa', 'UTC', '{"name": "HQ"}', 'testpack', 1)$$,
  '42501', null, 'create_client_with_pack needs MFA');

-- ---------------------------------------------------------------- catalog guards
reset role;

select is(
  (select array_agg(has_function_privilege(r.role, f.sig, 'execute') order by f.sig, r.role)
   from (values ('public.apply_pack(bigint, text, integer)'),
                ('public.create_client_with_pack(bigint, text, text, jsonb, text, integer)')) f (sig)
   cross join (values ('anon'), ('authenticated')) r (role)),
  array[false, true, false, true], 'both functions are executable by authenticated only');
select is(
  (select count(*) from pg_proc
   where oid in ('public.apply_pack(bigint, text, integer)'::regprocedure,
                 'public.create_client_with_pack(bigint, text, text, jsonb, text, integer)'::regprocedure)
     and (prosecdef or proconfig is null or not proconfig @> array['search_path=""'])),
  0::bigint, 'both functions are security invoker with an empty search_path');

select * from finish();
rollback;
