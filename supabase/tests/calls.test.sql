begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(52);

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

-- Calls on the client's own Twilio numbers (engine Task 83): the calls table and who reads it, call_record (the voice route's: one row per
-- call by its id, one timeline line, call.missed once for an unanswered call with a contact), each number's call settings and who changes
-- them (number_calls_set, the service role after the owner's or admin's check; the number's earlier voice address kept in private), the
-- daily trim, and EN32b: a run that a call-started run added inherits the call, so the send gate's text-back block applies to it too.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- M = owner of agency 1 (client A)   S = staff of agency 1, assigned to A   M2 = owner of agency 2 (client C)
-- A has one number and contact k (Ann, +13125550111); F is a funding (status-only) client of agency 1.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.c, v.p, now() - interval '1 day' from agencies a
  join (values ('agency-1', 'A', null), ('agency-1', 'F', 'funding'), ('agency-2', 'C', null)) v (n, c, p) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, phone) select id, 'Ann', '+13125550111' from clients where name in ('A', 'F', 'C');
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', '+1312555' || lpad((id % 10000)::text, 4, '0'), 'PN' || md5(id::text) from clients;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f, (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as k,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'F') as kf,
       (select n.id from phone_numbers n join clients c on c.id = n.client_id where c.name = 'A') as n,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '22222222-2222-2222-2222-222222222222'::uuid as m2;
grant select on fx to authenticated, service_role;

-- rec(sid, answered): call_record for client A as the voice route calls it (service_role), for contact k on A's number; null answered is
-- left out (not given); a contact of -1 is k
create function pg_temp.rec(p_sid text, p_answered boolean, p_contact bigint default -1) returns bigint language sql as $$
  select public.call_record((select a from fx), jsonb_strip_nulls(jsonb_build_object(
    'provider', 'twilio', 'provider_call_id', p_sid, 'direction', 'in', 'contact_id', case when p_contact = -1 then (select k from fx) else p_contact end, 'phone_number_id', (select n from fx),
    'started_at', now(), 'answered', p_answered)));
$$;
grant execute on function pg_temp.rec(text, boolean, bigint) to service_role;

-- ---------------------------------------------------------------- call_record

set local role service_role;
select is(pg_temp.rec('CA1', null), pg_temp.rec('CA1', null), 'the same call twice is stored once');
reset role;
select is((select count(*) from private.automation_events where kind = 'call.missed'), 0::bigint, 'a call in progress emits nothing');
set local role service_role;
select lives_ok($$select pg_temp.rec('CA1', false)$$, 'the call ends unanswered');
select lives_ok($$select pg_temp.rec('CA1', false)$$, 'the same end again');
reset role;
select is((select count(*) from private.automation_events where kind = 'call.missed'), 1::bigint, 'an unanswered call emits call.missed once');
select is((select array[source, external_id, subject_type, subject_id::text, contact_id::text, payload::text] from private.automation_events where kind = 'call.missed'),
  array['twilio', 'call:CA1', 'contact', (select k from fx)::text, (select k from fx)::text,
        jsonb_build_object('vars', jsonb_build_object('caller', 'Ann', 'call_id', (select id from calls where provider_call_id = 'CA1')::text), 'match', jsonb_build_object('provider', 'twilio'))::text],
  'call.missed is the contact''s, keyed on the call, matched on the provider, and names the caller for the alert and the call (R4b-1: its length is a condition)');
select is((select count(*) from activities where type = 'call' and body = jsonb_build_object('call_id', (select id from calls where provider_call_id = 'CA1'))), 1::bigint,
  'the call is on the contact''s timeline once');
set local role service_role;
select lives_ok($$select pg_temp.rec('CA2', true)$$, 'an answered call');
reset role;
select is((select count(*) from private.automation_events where kind = 'call.missed'), 1::bigint, 'an answered call emits nothing');
set local role service_role;
select pg_temp.rec('CA2', false);
reset role;
select is((select answered from calls where provider_call_id = 'CA2'), true, 'a call once answered stays answered, whatever arrives later');
select is((select count(*) from private.automation_events where kind = 'call.missed'), 1::bigint, '... and emits nothing');
set local role service_role;
select pg_temp.rec('CA3', null, null);
select pg_temp.rec('CA3', false, null);
reset role;
select is((select count(*) from private.automation_events where kind = 'call.missed'), 1::bigint, 'a call with no contact (a withheld number) emits nothing');
select is((select count(*) from activities where type = 'call'), 2::bigint, '... and adds no timeline line');
set local role service_role;
select public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CA1", "duration_seconds": 42, "voicemail_ref": "RE1", "voicemail_seconds": 30}');
reset role;
select is((select array[duration_seconds, voicemail_seconds]::text || voicemail_ref || answered::text || contact_id::text from calls where provider_call_id = 'CA1'),
  '{42,30}RE1false' || (select k from fx)::text, 'a later callback adds its fields and keeps the others');
update contacts set first_name = null where id = (select k from fx);
set local role service_role;
select pg_temp.rec('CA4', false);
reset role;
select is((select payload -> 'vars' ->> 'caller' from private.automation_events where external_id = 'call:CA4'), '+13125550111', 'a caller with no first name is named by the number');
update contacts set first_name = 'Ann' where id = (select k from fx);
set local role service_role;
select throws_ok($$select public.call_record((select a from fx), '{"provider": "twilio"}')$$, '22023', null, 'a call needs its provider and its id');
select throws_ok($$select public.call_record((select a from fx), jsonb_build_object('provider', 'twilio', 'provider_call_id', 'CA9', 'direction', 'in',
                                                                                     'phone_number_id', (select id from phone_numbers where client_id = (select c from fx))))$$,
  '23503', null, 'a call cannot name another client''s number');
reset role;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where name = 'A';
set local role service_role;
select is(pg_temp.rec('CA5', false), null, 'a client in Deleted gets no call row');
reset role;
select is((select count(*) from calls where provider_call_id = 'CA5'), 0::bigint, '... and nothing is written');
update clients set deleted_at = null, deleted_from_status = null, status = 'active' where name = 'A';

-- ---------------------------------------------------------------- who reads calls

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from calls), 4::bigint, 'staff read their client''s calls');
select throws_ok($$update phone_numbers set forward_to = '{+13125550100}'$$, '42501', null, 'members cannot change call settings');
select throws_ok($$insert into calls (client_id, provider, provider_call_id, direction) select a, 'twilio', 'CAx', 'in' from fx$$, '42501', null, 'members write no calls');
select throws_ok($$select public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CAy", "direction": "in"}')$$, '42501', null,
  'members cannot call call_record');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1"}';
set local role authenticated;
select is((select count(*) from calls), 0::bigint, 'without MFA a member reads no calls');
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from calls), 0::bigint, 'another agency reads none of them');
reset role;

-- ---------------------------------------------------------------- each number's call settings

select throws_ok($$update phone_numbers set forward_to = '{+13125550100,+13125550101,+13125550102,+13125550103}'$$, '23514', null, 'a fourth forward number is refused');
select throws_ok($$update phone_numbers set forward_to = '{3125550100}'$$, '23514', null, 'a forward number is in E.164');
select throws_ok($$update phone_numbers set forward_to = array[null]::text[]$$, '23514', null, 'a forward number is never empty');
select throws_ok($$update phone_numbers set ring_seconds = 61$$, '23514', null, 'calls ring at most 60 seconds');
select throws_ok($$update phone_numbers set voicemail_greeting = repeat('x', 301)$$, '23514', null, 'a greeting is at most 300 characters');
select is((select array[voice_on::text, forward_to::text, ring_seconds::text, coalesce(voicemail_greeting, '-')] from phone_numbers where id = (select n from fx)),
  array['false', '{}', '20', '-'], 'a number takes no calls until it is switched on, rings 20 seconds and has the default greeting');

set local role service_role;
select lives_ok($$select public.number_calls_set((select a from fx), (select n from fx), true, '{+13125550100}', 25, null, '{"voice_url": "https://before.test/v"}', (select m from fx))$$,
  'the owner switches calls on for a number');
select public.number_calls_set((select a from fx), (select n from fx), true, '{+13125550100,+13125550101}', 30, 'Hi', '{"voice_url": "https://ours.test/in"}', (select m from fx));
select is(public.number_voice_before((select a from fx), (select n from fx)), '{"voice_url": "https://before.test/v"}'::jsonb,
  'the number''s earlier voice address is kept from the first switch-on, not overwritten by a later save');
reset role;
select is((select array[voice_on::text, forward_to::text, ring_seconds::text, voicemail_greeting] from phone_numbers where id = (select n from fx)),
  array['true', '{+13125550100,+13125550101}', '30', 'Hi'], 'the settings are saved');
select is((select array[action, actor_user_id::text, object_type, object_id, coalesce(after::text, '')] from audit_log order by id desc limit 1),
  array['messaging.number_calls_set', '11111111-1111-1111-1111-111111111111', 'phone_number', (select n from fx)::text, ''], 'a change is audited, with ids only');
set local role service_role;
select public.number_calls_set((select a from fx), (select n from fx), false, '{}', 20, null, null, (select m from fx));
select is(public.number_voice_before((select a from fx), (select n from fx)), null, 'switched off, the earlier address is let go (it was put back in Twilio)');
select throws_ok($$select public.number_calls_set((select c from fx), (select n from fx), true, '{}', 20, null, null, (select m from fx))$$, 'P0002', null,
  'another client''s number is not changed');
select is(public.number_voice_before((select c from fx), (select n from fx)), null, '... nor read');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.number_calls_set((select a from fx), (select n from fx), true, '{}', 20, null, null, (select m from fx))$$, '42501', null,
  'members change call settings only through the app (the owner''s or admin''s check first)');
select is((select count(*) from information_schema.tables where table_schema = 'private' and table_name = 'number_voice_before'), 0::bigint,
  'members cannot see where a number''s calls went before (a voice address can hold a credential)');
reset role;

select is((select count(*) from pg_proc p
           where p.oid in ('public.call_record(bigint, jsonb)'::regprocedure, 'public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean)'::regprocedure,
                           'public.number_voice_before(bigint, bigint)'::regprocedure, 'private.enrollment_from_call()'::regprocedure)
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']),
  4::bigint, 'the four are postgres-owned definers with an empty search_path');
select is((select array_agg(f || ':' || r order by f, r) from unnest(array['anon', 'authenticated', 'service_role']) r,
             unnest(array['public.call_record(bigint, jsonb)', 'public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean)',
                          'public.number_voice_before(bigint, bigint)', 'private.enrollment_from_call()', 'private.calls_trim()']) f
           where has_function_privilege(r, f, 'execute')),
  array['public.call_record(bigint, jsonb):service_role', 'public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean):service_role',
        'public.number_voice_before(bigint, bigint):service_role'],
  'only the service role runs them; no API role runs the trigger or the trim');

-- ---------------------------------------------------------------- the daily trim

select is((select schedule || ' ' || command from cron.job where jobname = 'calls-trim'), '53 3 * * * select private.calls_trim()', 'old calls are trimmed daily');
insert into calls (client_id, provider, provider_call_id, direction, created_at) select f, 'twilio', 'CAold-f', 'in', now() - interval '2 years' from fx;
update calls set created_at = now() - interval '14 months' where provider_call_id = 'CA2';
select private.calls_trim();
select is((select array_agg(provider_call_id order by provider_call_id) from calls), array['CA1', 'CA3', 'CA4', 'CAold-f'],
  'a call older than 13 months goes; a status-only client''s stays 5 years');

-- ---------------------------------------------------------------- EN32b: a run added by a call-started run inherits the call

insert into workflows (client_id, name, draft, trigger_kinds) select a, v.n, '{}', v.k::text[] from fx join (values ('Call', '{call.missed}'), ('Texts', '{manual}')) v (n, k) on true;
insert into workflow_versions (client_id, workflow_id, version, definition) select client_id, id, 1, '{}' from workflows;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id)
  select v.client_id, v.workflow_id, v.id, (select k from fx), 'contact', (select k from fx) from workflow_versions v join workflows w on w.id = v.workflow_id where w.name = 'Call';
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, caused_by_enrollment_id)
  select client_id, 'manual', 'engine', 'add-to-texts', 'contact', contact_id, contact_id, id from enrollments;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, caused_by_event_id)
  select v.client_id, v.workflow_id, v.id, (select k from fx), 'contact', (select k from fx), (select id from private.automation_events where external_id = 'add-to-texts')
  from workflow_versions v join workflows w on w.id = v.workflow_id where w.name = 'Texts';
select is((select array_agg(from_call order by id) from enrollments), array[false, true], 'a run that a call-started run added carries the call');
insert into consents (client_id, contact_id, channel, purpose, status, source) select a, k, 'sms', 'transactional', 'granted', 'form' from fx;
select is(private.send_gate((select a from fx), (select k from fx), 'sms', 'transactional', (select id from workflows where name = 'Texts'), null, null, false, now()) ->> 'reason',
  'TEXT_BACK_BLOCKED', 'its texts are blocked like a call-started run''s (gate 1)');
update enrollments set status = 'completed' where from_call;
select isnt(private.send_gate((select a from fx), (select k from fx), 'sms', 'transactional', (select id from workflows where name = 'Texts'), null, null, false, now()) ->> 'reason',
  'TEXT_BACK_BLOCKED', 'once that run ended, a later run of the workflow texts as usual');
insert into contact_dnd (client_id, contact_id, channel, source) select a, k, 'voice', 'manual' from fx;
select is(private.send_gate((select a from fx), (select k from fx), 'voice', 'transactional', null, null, null, false, now()) ->> 'reason', 'DND',
  'the gate takes calls too (a call out waits for a later task): Do not disturb on calls blocks one');

-- ---------------------------------------------------------------- Task 93: call recording per number, off by default

select is((select array[record_calls::text, record_notice] from phone_numbers where id = (select n from fx)), array['false', 'This call may be recorded.'],
  'recording is off by default, with the usual notice');
select throws_ok($$update phone_numbers set record_notice = '  '$$, '23514', null, 'the notice callers hear first is never empty');
set local role service_role;
select public.number_calls_set((select a from fx), (select n from fx), true, '{}', 20, null, null, (select m from fx), true, 'Calls are recorded.');
select public.number_calls_set((select a from fx), (select n from fx), true, '{}', 20, null, null, (select m from fx));
select public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CArec", "direction": "in", "recording_ref": "RE1", "recording_seconds": 95}');
reset role;
select is((select array[record_calls::text, record_notice] from phone_numbers where id = (select n from fx)), array['true', 'Calls are recorded.'],
  'the owner turns recording on with their own words; a save that leaves them out keeps them');
select is((select array[recording_ref, recording_seconds::text, coalesce(voicemail_ref, '-')] from calls where provider_call_id = 'CArec'), array['RE1', '95', '-'],
  'a call''s recording id is kept apart from its voicemail');

select * from finish();
rollback;
