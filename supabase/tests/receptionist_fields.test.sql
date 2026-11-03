begin;
create extension if not exists pgtap with schema extensions;
select plan(64);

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

-- Task RXb-3 (spec rx-receptionist-spec.md revision 2.2, §8.4, §10.10, §12, §15.3, §15.4; C288, C312): the receptionist's field writes and
-- workflow starts, and the verified-caller rules in the database.
--  * calls.contact_new: the call's contact was made by this call; call_record keeps it as caller_verified is kept.
--  * receptionist_field_set and receptionist_workflow_start (service role): a live session's current socket generation (C288); the call's own
--    contact; the owner's list; never consent, DND, owner, tags, email, phone, stage, status or a money field; values checked by type; a
--    contact that existed before the call only for a verified caller (exactly TN-Validation-Passed-A and the contact's own number), blank
--    fields only, a filled one a note for staff; a workflow on, startable by hand, on the contact, else WF004; an unverified caller's start on
--    an existing contact a note for staff.
-- Fixtures (superuser, C296; rolled back at the end): agency 1: A (the receptionist live; contacts Old "Ann" with a brand, New, Bo) and B
-- (contact Bea). A's fields: service_address, gate_note (text), equipment_brand (dropdown), qualified (boolean), and the ones never written:
-- monthly_dues (money), birthday (date), home_sq_ft (number), membership_status, marketing_consent. Sessions are made directly, each claimed
-- by its socket at generation 1.
insert into agencies (name, is_demo) values ('agency-1', false);
insert into clients (agency_id, name, timezone) select a.id, v.c, 'America/Chicago' from agencies a, (values ('A'), ('B')) v (c);
insert into contacts (client_id, first_name, phone, custom)
  select c.id, v.f, v.p, v.custom::jsonb from clients c
  join (values ('A', 'Ann', '+13125550111', '{"equipment_brand": "Trane"}'), ('A', null, '+13125550122', '{}'), ('A', 'Bo', '+13125550133', '{}'),
               ('B', 'Bea', '+13125550144', '{}')) v (n, f, p, custom) on v.n = c.name;
insert into field_definitions (client_id, object, key, label, type, options)
  select c.id, 'contact', v.k, v.l, v.t, v.o::jsonb from clients c
  join (values ('service_address', 'Service address', 'text', null), ('gate_note', 'Gate note', 'text', null),
               ('equipment_brand', 'Equipment brand', 'dropdown', '["Trane", "Carrier"]'), ('qualified', 'Qualified', 'boolean', null),
               ('monthly_dues', 'Monthly dues', 'money', null), ('birthday', 'Birthday', 'date', null), ('home_sq_ft', 'Home square feet', 'number', null),
               ('membership_status', 'Membership status', 'dropdown', '["Active"]'), ('marketing_consent', 'Marketing consent', 'boolean', null)) v (k, l, t, o)
  on c.name = 'A';

create function pg_temp.wf(p_client text, p_name text, p_triggers jsonb, p_subject text default 'contact', p_enabled boolean default true) returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = p_client);
  v_def jsonb := jsonb_build_object('schema', 1, 'triggers', p_triggers, 'settings', jsonb_build_object('subject', p_subject), 'goals', '[]'::jsonb,
                                    'nodes', '[{"id": "n_first1", "type": "exit"}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = p_enabled, trigger_kinds = array(select t ->> 'kind' from jsonb_array_elements(p_triggers) t)
  where id = v_w;
  return v_w;
end $$;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from contacts where first_name = 'Ann') as old, (select id from contacts where phone = '+13125550122') as new,
       (select id from contacts where first_name = 'Bo') as bo,
       pg_temp.wf('A', 'Estimate follow-up', '[{"kind": "manual"}]') as w_ok,
       pg_temp.wf('A', 'Not ticked', '[{"kind": "manual"}]') as w_unticked,
       pg_temp.wf('A', 'Off', '[{"kind": "manual"}]', 'contact', false) as w_off,
       pg_temp.wf('A', 'Missed calls', '[{"kind": "call.missed"}]') as w_trigger,
       pg_temp.wf('A', 'For the business', '[{"kind": "manual"}]', 'client') as w_client,
       pg_temp.wf('A', 'Deleted', '[{"kind": "manual"}]') as w_deleted,
       pg_temp.wf('B', 'Another client''s', '[{"kind": "manual"}]') as w_b;
update workflows set deleted_at = now() where id = (select w_deleted from fx);
insert into receptionist_settings (client_id, status, record, allowed_fields, allowed_workflows)
  select a, 'live', false,
         array['contact.first_name', 'contact.last_name', 'contact.service_address', 'contact.equipment_brand', 'contact.qualified', 'contact.email',
               'contact.phone', 'contact.owner_user_id', 'contact.tags', 'contact.monthly_dues', 'contact.birthday', 'contact.home_sq_ft',
               'contact.membership_status', 'contact.marketing_consent', 'contact.nickname'],
         array[w_ok, w_off, w_trigger, w_client, w_deleted, w_b]
  from fx;

-- a call in for a contact (null: a withheld caller), recorded as the `in` step records it
create function pg_temp.call(p_sid text, p_contact bigint, p_new boolean default null) returns bigint language sql as $$
  select public.call_record((select a from fx), jsonb_strip_nulls(jsonb_build_object('provider', 'twilio', 'provider_call_id', p_sid, 'direction', 'in',
                                                                                     'contact_id', p_contact, 'contact_new', p_new)));
$$;
-- its live session, its socket's claim made at generation 1 (fixtures, C296): the caller's number, and whether Twilio attested it
create function pg_temp.session(p_call bigint, p_from text, p_verified boolean) returns uuid language sql as $$
  insert into receptionist_sessions (client_id, call_id, contact_id, kind, caller_sha256, caller_verified, key_sha256, key_used_at, socket_open_at, socket_gen, notice_sent_at)
  select c.client_id, c.id, c.contact_id, 'live', private.phone_hash(coalesce(p_from, 'withheld')), p_verified, sha256(convert_to(gen_random_uuid()::text, 'UTF8')),
         now(), now(), 1, now()
  from calls c where c.id = p_call
  returning id;
$$;
create function pg_temp.set(p_session uuid, p_key text, p_value jsonb, p_gen int default 1) returns text language sql as $$
  select public.receptionist_field_set((select a from fx), p_session, p_gen, p_key, p_value);
$$;
create function pg_temp.start(p_session uuid, p_workflow bigint, p_gen int default 1) returns text language sql as $$
  select public.receptionist_workflow_start((select a from fx), p_session, p_gen, p_workflow);
$$;
create function pg_temp.notes(p_contact bigint) returns bigint language sql as $$
  select count(*) from activities where contact_id = p_contact and type = 'note';
$$;

-- the sessions: a new contact made by the call (unverified); the old contact, verified; the old contact, unverified; the old contact, attested
-- but from another number; a withheld caller with no contact
create temp table s as
select pg_temp.session(pg_temp.call('CANEW', (select new from fx), true), '+13125550122', false) as new,
       pg_temp.session(pg_temp.call('CAOLDV', (select old from fx), false), '+13125550111', true) as old_v,
       pg_temp.session(pg_temp.call('CAOLDU', (select old from fx), false), '+13125550111', false) as old_u,
       pg_temp.session(pg_temp.call('CAOLDX', (select old from fx)), '+13125550199', true) as old_other,
       pg_temp.session(pg_temp.call('CANONE', null), null, true) as none;
grant select on fx, s to service_role;

-- ---------------------------------------------------------------- who may call them, and how they are made

select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.receptionist_field_set(bigint, uuid, integer, text, jsonb)', 'public.receptionist_workflow_start(bigint, uuid, integer, bigint)',
                             'public.call_record(bigint, jsonb)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true, false, false, true], 'the two definers and the re-created call_record are the service role''s only');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.receptionist_writer(bigint, uuid, integer)', 'private.receptionist_field_forbidden(text)',
                             'private.receptionist_note(bigint, bigint, bigint, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, false, false, false, false], 'the shared checks are no API role''s');
select is((select count(*) from pg_proc where proname in ('receptionist_field_set', 'receptionist_workflow_start', 'receptionist_writer', 'receptionist_note', 'call_record')
             and prosecdef and proconfig @> array['search_path=""']), 5::bigint, 'each definer runs with an empty search_path');
select is((select count(*) from pg_proc where proname in ('receptionist_field_set', 'receptionist_workflow_start', 'receptionist_writer', 'receptionist_note',
                                                        'receptionist_field_forbidden', 'call_record')),
  6::bigint, 'no overloads');

set local role service_role;
select is(public.receptionist_field_set((select a from fx), (select new from s), 1, 'contact.first_name', '"Maria"'), 'set',
  'the service role writes a field on the call''s own contact');
reset role;

-- ---------------------------------------------------------------- calls.contact_new (call_record keeps it)

select is((select contact_new from calls where provider_call_id = 'CANEW'), true, 'call_record stores that the call made its contact');
select pg_temp.call('CANEW', null);
select is((select contact_new from calls where provider_call_id = 'CANEW'), true, '... and a later write that does not name it keeps it');
select is((select contact_new from calls where provider_call_id = 'CAOLDX'), false, 'a call that does not say so did not make its contact');

-- ---------------------------------------------------------------- the session a write comes from (C288, NI1)

select throws_ok(format('select pg_temp.set(%L, ''contact.last_name'', ''"Ruiz"'', 2)', (select new from s)), 'RC023', 'This call has ended.',
  'a write with another generation than the socket''s is refused');
select throws_ok(format('select pg_temp.start(%L, %s, 0)', (select new from s), (select w_ok from fx)), 'RC023', 'This call has ended.',
  '... a workflow start too');
select throws_ok(format('select public.receptionist_field_set(%s, %L, 1, ''contact.last_name'', ''"Ruiz"'')', (select b from fx), (select new from s)), 'RC023',
  'This call has ended.', 'another client''s session is no session');
update receptionist_sessions set key_used_at = null, socket_open_at = null where id = (select old_u from s);
select throws_ok(format('select pg_temp.set(%L, ''contact.last_name'', ''"Ruiz"'')', (select old_u from s)), 'RC023', 'This call has ended.',
  'a generation no socket claimed writes nothing');
update receptionist_sessions set key_used_at = now() where id = (select old_u from s);
update receptionist_sessions set kind = 'test_call' where id = (select old_other from s);
select throws_ok(format('select pg_temp.set(%L, ''contact.last_name'', ''"Ruiz"'')', (select old_other from s)), 'RC023', 'This call has ended.',
  'a test call writes nothing (its tools are the dry run''s)');
update receptionist_sessions set kind = 'live' where id = (select old_other from s);
update receptionist_sessions set ended_at = now() where id = (select new from s);
select throws_ok(format('select pg_temp.set(%L, ''contact.last_name'', ''"Ruiz"'')', (select new from s)), 'RC023', 'This call has ended.', 'an ended session writes nothing');
update receptionist_sessions set ended_at = null where id = (select new from s);
select throws_ok(format('select pg_temp.set(%L, ''contact.first_name'', ''"Ana"'')', (select none from s)), 'RC021', 'The receptionist can''t change this caller''s record.',
  'a withheld caller''s session has no contact to write');
select throws_ok(format('select pg_temp.start(%L, %s)', (select none from s), (select w_ok from fx)), 'RC021', 'The receptionist can''t change this caller''s record.',
  '... and starts no workflow');
update receptionist_sessions set contact_id = (select bo from fx) where id = (select none from s);
select throws_ok(format('select pg_temp.set(%L, ''contact.first_name'', ''"Ana"'')', (select none from s)), 'RC021', 'The receptionist can''t change this caller''s record.',
  'a session whose contact is not the call''s writes to neither');
select is((select first_name from contacts where id = (select bo from fx)), 'Bo', '... and Bo is unchanged');
-- mutant S6's pin: a session pointing at another contact than its call's (Bo; the call's is Old) writes to neither
update receptionist_sessions set contact_id = (select bo from fx) where id = (select old_v from s);
select throws_ok(format('select pg_temp.set(%L, ''contact.last_name'', ''"Lee"'')', (select old_v from s)), 'RC021', 'The receptionist can''t change this caller''s record.',
  'a session whose contact differs from its call''s, though the call has one, writes nothing');
select is((select string_agg(coalesce(last_name, '-'), ',') from contacts where id in ((select old from fx), (select bo from fx))), '-,-', '... to either contact');
update receptionist_sessions set contact_id = (select old from fx) where id = (select old_v from s);

-- ---------------------------------------------------------------- the owner's list and the fields never written

select throws_ok(format('select pg_temp.set(%L, ''contact.gate_note'', ''"Blue gate"'')', (select new from s)), 'RC012', 'That field isn''t on the receptionist''s list.',
  'a field the owner did not tick');
create function pg_temp.code(p_session uuid, p_key text, p_value jsonb) returns text language plpgsql as $$
begin
  perform pg_temp.set(p_session, p_key, p_value);
  return 'written';
exception when others then
  return sqlstate;
end $$;
select is((select array_agg(pg_temp.code((select new from s), 'contact.' || k, '"x"') order by k)
           from unnest(array['email', 'phone', 'owner_user_id', 'tags']) k),
  array['RC012', 'RC012', 'RC012', 'RC012'], 'ticked or not, never email, phone, owner or tags');
select is((select array_agg(pg_temp.code((select new from s), 'contact.' || k, v::jsonb) order by k)
           from (values ('membership_status', '"Active"'), ('marketing_consent', 'true'), ('monthly_dues', '"40"'), ('birthday', '"1990-01-02"'),
                        ('home_sq_ft', '"1800"'), ('nickname', '"Sam"')) v (k, v)),
  array['RC012', 'RC012', 'RC012', 'RC012', 'RC012', 'RC012'],
  'never a status or consent field, a money field, a date or a number (digits are code''s, §8.7), or a field the client does not define');
select is((select array_agg(private.receptionist_field_forbidden(k) order by k)
           from unnest(array['address_street', 'do_not_call', 'first_name', 'lifecycle_stage', 'opt_in_texts', 'optional_notes', 'owner', 'owner_or_renter',
                             'sms_dnd', 'website']) k),
  array[true, true, false, true, true, false, true, false, true, true],
  'forbidden: every core column but the names, and keys that read as consent, DND, owner or stage; owner_or_renter and optional_notes are not');
-- m6 (EN541): more ways of naming a consent or DND field (the integration suite runs one key list through both lists: parity)
select is((select array_agg(private.receptionist_field_forbidden(k) order by k)
           from unnest(array['dnc_list', 'do_not_text', 'donotcall', 'newsletter_subscribed', 'no_calls', 'no_email', 'no_of_units', 'no_texts', 'nonprofit_name',
                             'permit_number', 'sms_permission', 'stop', 'stopwatch', 'texts_stopped', 'unsub']) k),
  array[true, true, true, true, true, true, false, true, false, false, true, true, false, true, true],
  'forbidden too: dnc, do not text, donotcall, subscribed, no_ calls, email or texts, permission, stop, unsub; not no_of_units, nonprofit, permit or stopwatch');
select is((select first_name || '|' || coalesce(last_name, '') || '|' || custom::text from contacts where id = (select new from fx)), 'Maria||{}', '... and nothing was written');

-- ---------------------------------------------------------------- values, checked by type

select is((select array_agg(pg_temp.code((select new from s), k, v::jsonb) order by k, v)
           from (values ('contact.first_name', '"R2D2"'), ('contact.first_name', '"evil.com"'), ('contact.first_name', '" Ann"'), ('contact.first_name', '7'),
                        ('contact.equipment_brand', '"Lennox"'), ('contact.qualified', '"true"'), ('contact.service_address', '"  "'),
                        ('contact.service_address', to_jsonb(repeat('a', 301))::text), ('contact.service_address', to_jsonb(e'12 Main St\u0007'::text)::text)) v (k, v)),
  array['RC022', 'RC022', 'RC022', 'RC022', 'RC022', 'RC022', 'RC022', 'RC022', 'RC022'],
  'a name with digits, dots or a space first, or not text; a choice not on the list; a yes or no as text; text blank, past 300 characters or with a control character');
select is(pg_temp.set((select new from s), 'contact.last_name', '"Núñez-O''Brien"'), 'set', 'a name with accents, a hyphen and an apostrophe');
select is(pg_temp.set((select new from s), 'contact.service_address', '"12 Main St, Apt 4"'), 'set', 'the address code took (digits allowed: code captured it)');
select is(pg_temp.set((select new from s), 'contact.equipment_brand', '"Carrier"'), 'set', 'a choice on the list');
select is(pg_temp.set((select new from s), 'contact.qualified', 'false'), 'set', 'a yes or no');

-- ---------------------------------------------------------------- a contact made on this call: any listed field, whoever calls

select is(pg_temp.set((select new from s), 'contact.first_name', '"Marie"'), 'set', 'the contact this call made takes a new value over its own (the caller is unverified)');
select is((select jsonb_build_object('first', first_name, 'last', last_name, 'custom', custom) from contacts where id = (select new from fx)),
  '{"first": "Marie", "last": "Núñez-O''Brien", "custom": {"qualified": false, "equipment_brand": "Carrier", "service_address": "12 Main St, Apt 4"}}'::jsonb,
  '... each value stored in its own place, in its stored form');
select is(pg_temp.notes((select new from fx)), 0::bigint, '... with no note');

-- ---------------------------------------------------------------- a contact that existed before: verified callers only, blank fields only

select throws_ok(format('select pg_temp.set(%L, ''contact.last_name'', ''"Lee"'')', (select old_u from s)), 'RC021', 'The receptionist can''t change this caller''s record.',
  'an unverified caller never writes to a contact that existed before the call (I3)');
select throws_ok(format('select pg_temp.set(%L, ''contact.last_name'', ''"Lee"'')', (select old_other from s)), 'RC021', 'The receptionist can''t change this caller''s record.',
  '... nor does an attested call from another number than the contact''s');
select is(pg_temp.set((select old_v from s), 'contact.last_name', '"Lee"'), 'set', 'a verified caller fills a blank field');
select is(pg_temp.set((select old_v from s), 'contact.qualified', 'true'), 'set', '... a blank custom one too');
select is(pg_temp.set((select old_v from s), 'contact.first_name', '"Anna"'), 'note', 'a filled field is never overwritten: a note for staff');
select is(pg_temp.set((select old_v from s), 'contact.first_name', '"Anna"'), 'note', '... the same again');
select is(pg_temp.set((select old_v from s), 'contact.equipment_brand', '"Carrier"'), 'note', '... a filled custom field too');
select is(pg_temp.set((select old_v from s), 'contact.first_name', '"Ann"'), 'set', 'the value it already holds is no change and no note');
select is((select jsonb_build_object('first', first_name, 'last', last_name, 'custom', custom) from contacts where id = (select old from fx)),
  '{"first": "Ann", "last": "Lee", "custom": {"qualified": true, "equipment_brand": "Trane"}}'::jsonb, 'the old contact: blanks filled, nothing overwritten');
select is((select array_agg(body ->> 'text' order by id) from activities where contact_id = (select old from fx) and type = 'note'),
  array['On a call, the caller gave a different First name: Anna. The record was not changed.',
        'On a call, the caller gave a different Equipment brand: Carrier. The record was not changed.'],
  'one note per value a call gave, in plain words, naming the field');
select is((select count(*) from activities where contact_id = (select old from fx) and type = 'note'
             and body ->> 'call_id' = (select call_id::text from receptionist_sessions where id = (select old_v from s))), 2::bigint, '... each naming the call');

-- ---------------------------------------------------------------- workflows

select throws_ok(format('select pg_temp.start(%L, %s)', (select new from s), (select w_unticked from fx)), 'RC013', 'That workflow isn''t on the receptionist''s list.',
  'a workflow the owner did not tick');
create function pg_temp.wfcode(p_session uuid, p_workflow bigint) returns text language plpgsql as $$
begin
  return pg_temp.start(p_session, p_workflow);
exception when others then
  return sqlstate;
end $$;
select is((select array_agg(pg_temp.wfcode((select new from s), w) order by n)
           from (values (1, (select w_off from fx)), (2, (select w_trigger from fx)), (3, (select w_client from fx)), (4, (select w_deleted from fx)),
                        (5, (select w_b from fx))) v (n, w)),
  array['WF004', 'WF004', 'WF004', 'WF004', 'WF004'],
  'ticked but off, not started by hand, on the business rather than the contact, deleted, or another client''s: never started (WF004)');
select is((select count(*) from private.automation_events where source = 'receptionist'), 0::bigint, '... and nothing is queued');
select is(pg_temp.start((select new from s), (select w_ok from fx)), 'started', 'a listed manual workflow starts for the contact this call made');
select is(pg_temp.start((select new from s), (select w_ok from fx)), 'started', '... asked again on the same call');
select is((select jsonb_agg(jsonb_build_object('kind', kind, 'subject', subject_type, 'subject_id', subject_id = (select new from fx),
                                               'contact', contact_id = (select new from fx), 'payload', payload))
           from private.automation_events where source = 'receptionist'),
  jsonb_build_array(jsonb_build_object('kind', 'manual', 'subject', 'contact', 'subject_id', true, 'contact', true,
                                       'payload', jsonb_build_object('match', jsonb_build_object('workflow_id', (select w_ok from fx))))),
  'one manual event a call, on the call''s own contact, naming the workflow, as a member''s start (the engine''s normal path)');
select is((select count(*)::int from engine_match_events(50)), 1, 'the matcher starts one run');
select is((select contact_id = (select new from fx) and workflow_id = (select w_ok from fx) and started_by is null from enrollments where workflow_id = (select w_ok from fx)),
  true, '... of that workflow, for the caller''s contact');
select is(pg_temp.start((select old_u from s), (select w_ok from fx)), 'note', 'an unverified caller on a contact that existed before: a note for staff, no start');
select is((select body ->> 'text' from activities where contact_id = (select old from fx) and type = 'note' and body ->> 'text' like '%asked for%'),
  'On a call, the caller asked for "Estimate follow-up". It was not started, because their number could not be confirmed.', '... in plain words');
select is(pg_temp.start((select old_u from s), (select w_ok from fx)), 'note', '... asked again on the same call');
select is(pg_temp.notes((select old from fx)), 3::bigint, '... still one note for it');
select is(pg_temp.start((select old_v from s), (select w_ok from fx)), 'started', 'a verified caller''s start on their existing contact');
select is((select count(*) from private.automation_events where source = 'receptionist' and contact_id = (select old from fx)), 1::bigint, '... queued once, for that contact');
select is((select count(*) from audit_log where action = 'runs.started' and object_id = (select w_ok::text from fx)), 2::bigint, 'each start is audited');

-- ---------------------------------------------------------------- m1 (EN541): a session with no caller hash is never verified

create temp table s2 as select pg_temp.session(pg_temp.call('CANOHASH', (select old from fx), false), '+13125550111', true) as nohash;
update receptionist_sessions set caller_sha256 = null where id = (select nohash from s2);
select throws_ok(format('select pg_temp.set(%L, ''contact.service_address'', ''"1 Elm St"'')', (select nohash from s2)), 'RC021',
  'The receptionist can''t change this caller''s record.', 'marked attested but with no caller hash: never verified, so no write to a contact that existed before');
select is(pg_temp.start((select nohash from s2), (select w_ok from fx)), 'note', '... and a workflow start is a note for staff');

-- ---------------------------------------------------------------- a client in Deleted (EN100)

update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where name = 'A';
select throws_ok(format('select pg_temp.set(%L, ''contact.last_name'', ''"Ruiz"'')', (select new from s)), 'RC023', 'This call has ended.', 'a client in Deleted: no write');
select throws_ok(format('select pg_temp.start(%L, %s)', (select new from s), (select w_ok from fx)), 'RC023', 'This call has ended.', '... and no start');

select * from finish();
rollback;
