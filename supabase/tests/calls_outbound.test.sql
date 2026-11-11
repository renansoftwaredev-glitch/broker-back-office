begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(89);

-- Self-contained (as calls.test.sql): every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R4b-1: calls out by ring-my-phone (each person's call settings, call_start, call_connect, the end through call_record), outcomes
-- (call_outcome_set, call.outcome once per change, 15 minutes) and the send gate's rule for a workflow After a call.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- agency 1: owner m (client A), staff s assigned to A, staff s2 assigned to nothing; agency 2 (demo): owner m2 (client C).
-- A (texts through Twilio, A2P approved) has number n and contacts Ann (k), Bo (b, Do not disturb on calls) and Nil (no phone); C has Cy.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'owner@c.example'),
  ('44444444-4444-4444-4444-444444444444', 'staff@a.example'), ('55555555-5555-5555-5555-555555555555', 'other@a.example');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, phone, timezone)
  select c.id, v.f, v.p, 'America/Chicago' from clients c
  join (values ('A', 'Ann', '+13125550111'), ('A', 'Bo', '+13125550112'), ('A', 'Nil', null), ('A', 'Mo', '+13125550114'), ('A', 'Lu', '+13125550115'),
               ('A', 'Pat', '+13125550116'), ('A', 'Uk', '+442079460958'), ('C', 'Cy', '+13125550113')) v (cn, f, p)
    on v.cn = c.name;
-- a zone where it is afternoon now (texts and calls go without a question) and one where it is night (EN313's question); one of these ten
-- always is, whatever the hour
create temp table zones as
select (select z from unnest(array['Pacific/Honolulu', 'America/Los_Angeles', 'America/Chicago', 'America/Sao_Paulo', 'Europe/London', 'Europe/Moscow',
                                   'Asia/Kolkata', 'Asia/Shanghai', 'Australia/Sydney', 'Pacific/Auckland']) z
        where extract(hour from now() at time zone z) between 12 and 17 limit 1) as open,
       (select z from unnest(array['Pacific/Honolulu', 'America/Los_Angeles', 'America/Chicago', 'America/Sao_Paulo', 'Europe/London', 'Europe/Moscow',
                                   'Asia/Kolkata', 'Asia/Shanghai', 'Australia/Sydney', 'Pacific/Auckland']) z
        where extract(hour from now() at time zone z) not between 7 and 20 limit 1) as quiet;
update contacts set timezone = (select open from zones) where first_name in ('Ann', 'Cy');
update contacts set timezone = null where first_name = 'Uk'; -- a UK number with no zone: quiet_until cannot tell its hours (ZN001)
insert into contact_dnd (client_id, contact_id, channel, source) select client_id, id, 'voice', 'manual' from contacts where first_name = 'Bo';
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', '+1312555' || lpad((id % 10000)::text, 4, '0'), 'PN' || md5(id::text) from clients;
insert into messaging_settings (client_id, sms_provider, a2p_status, a2p_provider) select id, 'twilio', 'approved', 'twilio' from clients;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from contacts where first_name = 'Ann') as k, (select id from contacts where first_name = 'Bo') as b,
       (select id from contacts where first_name = 'Nil') as nil, (select id from contacts where first_name = 'Cy') as cy,
       (select id from contacts where first_name = 'Mo') as mo, (select id from contacts where first_name = 'Lu') as lu,
       (select id from contacts where first_name = 'Pat') as pat, (select id from contacts where first_name = 'Uk') as uk,
       (select n.id from phone_numbers n join clients c on c.id = n.client_id where c.name = 'A') as n,
       (select n.id from phone_numbers n join clients c on c.id = n.client_id where c.name = 'C') as nc,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2,
       '44444444-4444-4444-4444-444444444444'::uuid as s, '55555555-5555-5555-5555-555555555555'::uuid as s2,
       repeat('ab', 32) as key;
grant select on fx to authenticated, service_role;

create function pg_temp.as_user(p_user uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(uuid, text) to authenticated, service_role;
-- call_start as `p_user` for contact p_contact of client A from A's number
create function pg_temp.start(p_user uuid, p_contact bigint, p_number bigint default null, p_aal text default 'aal2', p_anyway boolean default false) returns jsonb
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user, p_aal);
  set local role authenticated;
  return public.call_start((select a from fx), p_contact, coalesce(p_number, (select n from fx)), (select key from fx), p_anyway);
end;
$$;
grant execute on function pg_temp.start(uuid, bigint, bigint, text, boolean) to authenticated;
-- call_outcome_set as `p_user`
create function pg_temp.outcome(p_user uuid, p_call bigint, p_outcome text, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform pg_temp.as_user(p_user, p_aal);
  set local role authenticated;
  perform public.call_outcome_set(p_call, p_outcome);
end;
$$;
grant execute on function pg_temp.outcome(uuid, bigint, text, text) to authenticated;
create function pg_temp.outcome_events(p_call bigint) returns jsonb language sql as $$
  select coalesce(jsonb_agg(e.payload order by e.id), '[]') from private.automation_events e where e.kind = 'call.outcome' and e.payload -> 'vars' ->> 'call_id' = p_call::text;
$$;

-- ---------------------------------------------------------------- each person's call settings: own row only

select pg_temp.as_user((select m from fx));
set local role authenticated;
insert into user_call_settings (user_id, mode, cell_e164) values ('11111111-1111-1111-1111-111111111111', 'phone', '+13125550190');
select is((select count(*) from user_call_settings), 1::bigint, 'a person saves and reads their own row');
select throws_ok($$insert into user_call_settings (user_id, cell_e164) values ('44444444-4444-4444-4444-444444444444', '+13125550191')$$, '42501', null,
  'never a row for someone else');
select throws_ok($$update user_call_settings set cell_e164 = '+11125550100' where true$$, '23514', null, 'an area code cannot start with 1: refused');
select throws_ok($$update user_call_settings set cell_e164 = '+44207946095' where true$$, '23514', null, 'another country: refused');
select throws_ok($$update user_call_settings set mode = 'pager' where true$$, '23514', null, 'phone, browser or both');
reset role;
select pg_temp.as_user((select s from fx));
set local role authenticated;
select is((select count(*) from user_call_settings), 0::bigint, 'another person reads none of it');
update user_call_settings set cell_e164 = '+13125550192' where true;
delete from user_call_settings where true;
reset role;
select is((select cell_e164 from user_call_settings), '+13125550190', 'and changes and deletes none of it');
select pg_temp.as_user((select m from fx), 'aal1');
set local role authenticated;
select is((select count(*) from user_call_settings), 0::bigint, 'not even its owner before MFA (aal1)');
reset role;
set local role anon;
select throws_ok($$select count(*) from user_call_settings$$, '42501', null, 'anon nothing');
reset role;
-- staff s saves a cell too (for the calls below)
insert into user_call_settings (user_id, cell_e164) values ((select s from fx), '+13125550193');

-- ---------------------------------------------------------------- call_start: reach, phone, cell, number, the voice gate

create temp table started as select pg_temp.start((select m from fx), (select k from fx)) as r;
reset role;
select ok((select (r ->> 'call_id') is not null and r ->> 'cell' = '+13125550190' and r ->> 'demo' = 'false' from started), 'the owner calls Ann: the call and their cell');
select results_eq($$select client_id, contact_id, phone_number_id, provider, direction, placed_by, status, out_key_sha256, provider_call_id like 'pending-%', answered is null
                    from calls where id = (select (r ->> 'call_id')::bigint from started)$$,
  $$select a, k, n, 'twilio', 'out', m, 'ringing_agent', key, true, true from fx$$, 'a call out, placed by them, ringing their cell, with only the key''s hash');
select is((select count(*) from activities where type = 'call' and body ->> 'call_id' = (select r ->> 'call_id' from started)), 1::bigint, 'one timeline line');
select results_eq($$select last_direction, last_channel, preview, unread from conversations where contact_id = (select k from fx)$$,
  $$values ('out', 'call', 'Call in progress', 0)$$, 'the conversation shows the call, nothing unread');
select is(pg_temp.start((select s from fx), (select k from fx)) ->> 'cell', '+13125550193', 'assigned staff call with their own cell');
reset role;
-- one ringing call per person (fix round 1, M-1): a second press while the first still rings is refused, whatever the contact
select throws_ok($$select pg_temp.start((select m from fx), (select k from fx))$$, 'CL008', null, 'a second call while their first one rings: refused');
reset role;
select throws_ok($$select pg_temp.start((select m from fx), (select b from fx))$$, 'CL008', null, 'to another contact too');
reset role;
update calls set created_at = now() - interval '46 seconds' where placed_by in ((select m from fx), (select s from fx));
select throws_ok($$select pg_temp.start((select s2 from fx), (select k from fx))$$, 'CL001', null, 'staff not on the client: the contact is not found');
reset role;
select throws_ok($$select pg_temp.start((select m from fx), (select k from fx), null, 'aal1')$$, 'CL001', null, 'before MFA: not found');
reset role;
select throws_ok($$select pg_temp.start((select m from fx), (select cy from fx))$$, 'CL001', null, 'another agency''s contact: the same answer');
reset role;
select throws_ok($$select pg_temp.start((select m from fx), 999999999)$$, 'CL001', null, 'an unknown contact: the same answer');
reset role;
select throws_ok($$select pg_temp.start((select m from fx), (select nil from fx))$$, 'CL003', null, 'a contact with no phone');
reset role;
select throws_ok($$select pg_temp.start((select m from fx), (select k from fx), (select nc from fx))$$, 'CL004', null, 'another client''s number');
reset role;
delete from user_call_settings where user_id = (select m from fx);
select throws_ok($$select pg_temp.start((select m from fx), (select k from fx))$$, 'CL002', null, 'no cell saved: they are asked for it');
reset role;
insert into user_call_settings (user_id, cell_e164) values ((select m from fx), '+13125550190');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.call_start((select a from fx), (select k from fx), (select n from fx), 'nothex')$$, '22023', null, 'a key that is no sha-256 hash');
reset role;
create temp table before_gate as select count(*) as calls from calls;
select is(pg_temp.start((select m from fx), (select b from fx)), '{"refused": "DND"}'::jsonb, 'Do not disturb on calls: refused, in the gate''s words');
reset role;
insert into consents (client_id, contact_id, channel, purpose, status, source) select a, k, 'voice', 'transactional', 'revoked', 'manual' from fx;
select is(pg_temp.start((select m from fx), (select k from fx)) ->> 'refused', 'OPTED_OUT', 'they asked not to be called');
reset role;
delete from consents where channel = 'voice';
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Closed', (now() at time zone 'UTC')::date - 1, (now() at time zone 'UTC')::date + 1 from fx;
select is(pg_temp.start((select m from fx), (select k from fx)), '{"ask": true, "why": null, "local": null, "quiet": false, "closed": true, "first_name": "Ann"}'::jsonb,
  'a closed day asks first (EN312), and writes nothing');
reset role;
update contacts set timezone = (select quiet from zones) where first_name = 'Ann';
select is(pg_temp.start((select m from fx), (select k from fx)) - 'local' - 'why',
  '{"ask": true, "quiet": true, "closed": true, "first_name": "Ann"}'::jsonb, 'a closed day in their quiet hours asks once for both');
reset role;
select is(pg_temp.start((select m from fx), (select k from fx)) ->> 'why',
  (select case when (now() at time zone quiet)::time >= '20:00' then 'after' when extract(isodow from now() at time zone quiet) = 7 then 'sunday' else 'before' end from zones),
  'with why it is outside calling hours: before, after or a Sunday morning (fix round 2, M-6)');
reset role;
select is(pg_temp.start((select m from fx), (select k from fx)) ->> 'local', to_char(now() at time zone (select quiet from zones), 'FMHH12:MI AM'),
  'with their own time of day (EN313)');
reset role;
delete from client_closed_days;
select is(pg_temp.start((select m from fx), (select k from fx)) ->> 'quiet', 'true', 'their quiet hours alone ask too');
reset role;
update contacts set timezone = (select open from zones) where first_name = 'Ann';
update messaging_settings set holds = '{"all": true}' where client_id = (select a from fx);
select is(pg_temp.start((select m from fx), (select k from fx)) ->> 'refused', 'COUNSEL_HOLD', 'the owner paused the client');
reset role;
update messaging_settings set holds = '{"all": false, "workflows": []}' where client_id = (select a from fx);
select is((select count(*) from calls), (select calls from before_gate), 'a refused or asked call writes nothing');
-- R4b-4 fix round 1 (EN350): calls go to US and Canada numbers only, so a UK number (whose zone cannot be told, ZN001) is refused first
select throws_ok($$select pg_temp.start((select s from fx), (select uk from fx))$$, 'CL010', null, 'a number outside the US and Canada: refused (EN350)');
reset role;
-- "Call anyway" (p_anyway) goes on a closed day, never through Do not disturb
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Closed', (now() at time zone 'UTC')::date - 1, (now() at time zone 'UTC')::date + 1 from fx;
select is(pg_temp.start((select m from fx), (select b from fx), null, 'aal2', true), '{"refused": "DND"}'::jsonb, 'Call anyway never goes through Do not disturb');
reset role;
create temp table anyway as select pg_temp.start((select m from fx), (select k from fx), null, 'aal2', true) as r;
reset role;
select is((select status from calls where id = (select (r ->> 'call_id')::bigint from anyway)), 'ringing_agent', 'Call anyway on a closed day rings');
delete from client_closed_days;
-- a demo agency (EN283): no cell, no number; recorded, never rung
create temp table demo (r jsonb);
grant insert, select on demo to authenticated;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
insert into demo select public.call_start((select c from fx), (select cy from fx), null, (select key from fx));
reset role;
select results_eq($$select provider, status, phone_number_id is null, out_key_sha256 is null from calls where id = (select (r ->> 'call_id')::bigint from demo)$$,
  $$values ('demo', 'demo', true, true)$$, 'a demo agency''s call is recorded "demo", with no number or key');
select is((select preview from conversations where contact_id = (select cy from fx)), 'Demo call', 'and says so in the list');

-- ---------------------------------------------------------------- call_connect: once, under the lock

create temp table ids as select (r ->> 'call_id')::bigint as call from started;
grant select on ids to authenticated, service_role;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.call_connect((select a from fx), (select call from ids), 'CA' || repeat('1', 32))$$, '42501', null, 'members never connect a call');
reset role;
set local role service_role;
select is(public.call_connect((select a from fx), (select call from ids), 'CA' || repeat('1', 32)),
  jsonb_build_object('to', '+13125550111', 'first_name', 'Ann', 'from', (select e164 from phone_numbers where id = (select n from fx)), 'record_calls', false,
                     'record_notice', 'This call may be recorded.'),
  'the person answered: what to dial, from the business''s number');
select is(public.call_connect((select a from fx), (select call from ids), 'CA' || repeat('1', 32)), null, 'a replay: nothing, so no second dial');
select is(public.call_connect((select c from fx), (select call from ids), 'CA' || repeat('1', 32)), null, 'another client''s id: nothing');
select is(public.call_connect((select a from fx), 999999999, 'CA' || repeat('1', 32)), null, 'an unknown call: nothing');
select throws_ok($$select public.call_connect((select a from fx), (select call from ids), 'nope')$$, '22023', null, 'not a Twilio call id');
reset role;
select results_eq($$select status, provider_call_id from calls where id = (select call from ids)$$, $$values ('connecting', 'CA' || repeat('1', 32))$$,
  'connecting once, with Twilio''s call id');

-- ---------------------------------------------------------------- the end of a call out (call_record, the status callback's)

set local role service_role;
select public.call_record((select a from fx), jsonb_build_object('provider', 'twilio', 'provider_call_id', 'CA' || repeat('1', 32), 'answered', true));
select public.call_record((select a from fx), jsonb_build_object('provider', 'twilio', 'provider_call_id', 'CA' || repeat('1', 32), 'duration_seconds', 185, 'answered', false, 'ended', true));
reset role;
select results_eq($$select status, answered, duration_seconds from calls where id = (select call from ids)$$, $$values ('ended', true, 185)$$,
  'answered, then ended: its length kept');
select is((select private.call_preview(c) from calls c where c.id = (select call from ids)), 'Call, 4 min', 'the list says how long');
-- staff's call: their cell never answered
set local role service_role;
update calls set provider_call_id = 'CA' || repeat('2', 32) where placed_by = (select s from fx);
select public.call_record((select a from fx), jsonb_build_object('provider', 'twilio', 'provider_call_id', 'CA' || repeat('2', 32), 'answered', false, 'ended', true));
reset role;
select results_eq($$select status, answered from calls where placed_by = (select s from fx)$$, $$values ('not_connected', false)$$, 'never connected');
select is((select private.call_preview(c) from calls c where c.placed_by = (select s from fx)), 'Call, not connected', 'and says so');
select is((select count(*) from private.automation_events where kind = 'call.missed'), 0::bigint, 'a call out nobody answered is no missed call');
select is((select count(*) from consents where source = 'missed_call'), 0::bigint, 'and gives no texting consent');
-- a call in is as before
set local role service_role;
select public.call_record((select a from fx), jsonb_build_object('provider', 'twilio', 'provider_call_id', 'CAin', 'direction', 'in', 'contact_id', (select k from fx), 'answered', false, 'ended', true));
reset role;
select results_eq($$select status, (select count(*) from private.automation_events where kind = 'call.missed') from calls where provider_call_id = 'CAin'$$,
  $$values (null::text, 1::bigint)$$, 'a missed call in: call.missed as before, no status');

-- ---------------------------------------------------------------- outcomes

select pg_temp.outcome((select m from fx), (select call from ids), 'booked');
reset role;
select results_eq($$select outcome, outcome_by, outcome_at is not null from calls where id = (select call from ids)$$, $$select 'booked', m, true from fx$$,
  'one click stores the outcome and who chose it');
select is(pg_temp.outcome_events((select call from ids)),
  jsonb_build_array(jsonb_build_object('match', jsonb_build_object('outcome', 'booked', 'direction', 'out'),
                                       'vars', jsonb_build_object('caller', 'Ann', 'call_id', (select call from ids)::text, 'outcome', 'Booked'))),
  'call.outcome once, for the contact, with the outcome and direction to match');
select is((select subject_type || ':' || subject_id || ':' || contact_id from private.automation_events where kind = 'call.outcome'), (select 'contact:' || k || ':' || k from fx),
  'on the contact');
select pg_temp.outcome((select s from fx), (select call from ids), 'booked');
reset role;
select is(jsonb_array_length(pg_temp.outcome_events((select call from ids))), 1, 'the same outcome again: nothing fires');
create temp table first_at as select outcome_at from calls where id = (select call from ids);
select pg_temp.outcome((select s from fx), (select call from ids), 'connected');
reset role;
select results_eq($$select outcome, outcome_by, outcome_at = (select outcome_at from first_at) from calls where id = (select call from ids)$$,
  $$select 'connected', s, true from fx$$, 'changed within 15 minutes: the new one, its chooser; the window keeps its start');
select is(pg_temp.outcome_events((select call from ids)) -> 1 -> 'match' ->> 'outcome', 'connected', 'and call.outcome fires once more with it');
update calls set outcome_at = now() - interval '16 minutes' where id = (select call from ids);
select throws_ok($$select pg_temp.outcome((select m from fx), (select call from ids), 'wrong_number')$$, 'CL007', null, 'after 15 minutes it stays');
reset role;
select is(jsonb_array_length(pg_temp.outcome_events((select call from ids))), 2, 'and nothing fires');
select throws_ok($$select pg_temp.outcome((select m from fx), (select call from ids), 'maybe')$$, '22023', null, 'one of the five only');
reset role;
select throws_ok($$select pg_temp.outcome((select s2 from fx), (select call from ids), 'booked')$$, 'CL005', null, 'staff not on the client: not found');
reset role;
select throws_ok($$select pg_temp.outcome((select m from fx), (select call from ids), 'booked', 'aal1')$$, 'CL005', null, 'before MFA: not found');
reset role;
select throws_ok($$select pg_temp.outcome((select m2 from fx), (select call from ids), 'booked')$$, 'CL005', null, 'another agency: not found');
reset role;
select throws_ok($$select pg_temp.outcome((select m from fx), 999999999, 'booked')$$, 'CL005', null, 'an unknown call: the same');
reset role;
select throws_ok($$select pg_temp.outcome((select m from fx), (select id from calls where provider_call_id = 'CAin'), 'booked')$$, 'CL006', null,
  'a missed call in has no outcome');
reset role;
set local role service_role;
select public.call_record((select a from fx), jsonb_build_object('provider', 'twilio', 'provider_call_id', 'CAanswered', 'direction', 'in', 'contact_id', (select k from fx), 'answered', true));
reset role;
select throws_ok($$select pg_temp.outcome((select m from fx), (select id from calls where provider_call_id = 'CAanswered'), 'left_voicemail')$$, 'CL006', null,
  'an answered call in that has not ended yet (no length) has none (fix round 1, M-3)');
reset role;
select throws_ok($$select pg_temp.outcome((select m from fx), (select (r ->> 'call_id')::bigint from anyway), 'booked')$$, 'CL006', null, 'nor a call out still ringing');
reset role;
set local role service_role;
select public.call_record((select a from fx), jsonb_build_object('provider', 'twilio', 'provider_call_id', 'CAanswered', 'duration_seconds', 60, 'ended', true));
reset role;
select lives_ok($$select pg_temp.outcome((select m from fx), (select id from calls where provider_call_id = 'CAanswered'), 'left_voicemail')$$, 'an answered call in has one');
reset role;
insert into calls (client_id, contact_id, provider, provider_call_id, direction, answered, duration_seconds, created_at)
  select a, k, 'twilio', 'CAold', 'in', true, 120, now() - interval '25 hours' from fx;
select throws_ok($$select pg_temp.outcome((select m from fx), (select id from calls where provider_call_id = 'CAold'), 'booked')$$, 'CL006', null,
  'a day after a call ended, no first outcome (M-3)');
reset role;
select is(pg_temp.outcome_events((select id from calls where provider_call_id = 'CAanswered')) -> 0 -> 'match', '{"outcome": "left_voicemail", "direction": "in"}'::jsonb,
  'its direction is in');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$update calls set outcome = 'booked' where true$$, '42501', null, 'members change an outcome only through call_outcome_set');
reset role;

-- ---------------------------------------------------------------- the gate: After a call texts under the normal rules

insert into workflows (client_id, name, draft, trigger_kinds)
  select a, v.n, '{}', v.t::text[] from fx join (values ('After', '{call.outcome}'), ('Mixed', '{call.missed,call.outcome}'), ('Missed', '{call.missed}')) v (n, t) on true;
create function pg_temp.gate(p_name text, p_purpose text) returns text language sql as $$
  select private.send_gate((select a from fx), (select b from fx), 'sms', p_purpose, (select id from public.workflows where name = p_name), null, null, false,
                           '2026-10-14 12:00 America/Chicago') ->> 'reason';
$$;
select is(pg_temp.gate('After', 'transactional'), 'NO_CONSENT', 'After a call: no consent, no text (gate 3, not the call block)');
insert into consents (client_id, contact_id, channel, purpose, status, source) select a, b, 'sms', 'transactional', 'granted', 'form' from fx;
select is(pg_temp.gate('After', 'transactional'), null, 'with their consent it goes');
select is(pg_temp.gate('After', 'marketing'), 'NO_CONSENT', 'a marketing text needs marketing consent');
select is(pg_temp.gate('Mixed', 'transactional'), 'TEXT_BACK_BLOCKED', 'Missed call among its triggers: still blocked (the missed-call exception does not extend)');
select is(pg_temp.gate('Missed', 'transactional'), null, 'the missed-call reply still goes');
-- EN311 (the reviewer's probe): Mo's only text consent is the missed-call reply's
insert into consents (client_id, contact_id, channel, purpose, status, source, evidence) select a, mo, 'sms', 'transactional', 'granted', 'missed_call', 'call 1' from fx;
create function pg_temp.gate_mo(p_name text) returns text language sql as $$
  select private.send_gate((select a from fx), (select mo from fx), 'sms', 'transactional', (select id from public.workflows where name = p_name), null, null, false,
                           '2026-10-14 12:00 America/Chicago') ->> 'reason';
$$;
select is(pg_temp.gate_mo('After'), 'NO_CONSENT', 'After a call never texts on the missed-call reply''s consent (EN311)');
select is(pg_temp.gate_mo('Missed'), null, 'the missed-call reply itself still goes on it');
insert into consents (client_id, contact_id, channel, purpose, status, source) select a, mo, 'sms', 'transactional', 'granted', 'form' from fx;
select is(pg_temp.gate_mo('After'), null, 'with a consent of their own, After a call texts');
-- fix round 2, I-3 (the re-review's probes): a consent with no source counts as any consent does
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select a, lu, 'sms', 'transactional', v.st, v.src, now() - v.ago from fx
  join (values ('granted', 'form', interval '2 days'), ('revoked', null, interval '1 day')) v (st, src, ago) on true;
insert into consents (client_id, contact_id, channel, purpose, status, source) select a, pat, 'sms', 'transactional', 'granted', null from fx;
create function pg_temp.gate_of(p_contact bigint, p_name text) returns text language sql as $$
  select private.send_gate((select a from fx), p_contact, 'sms', 'transactional', (select id from public.workflows where name = p_name), null, null, false,
                           '2026-10-14 12:00 America/Chicago') ->> 'reason';
$$;
select is(pg_temp.gate_of((select lu from fx), 'After'), 'OPTED_OUT', 'granted on a form, then revoked by staff with no source: After a call gives OPTED_OUT');
select is(pg_temp.gate_of((select pat from fx), 'After'), null, 'a staff grant with no source: After a call texts');
-- EN32b: a run added by an After a call run carries no call
insert into workflows (client_id, name, draft, trigger_kinds) select a, v.n, '{}', '{manual}' from fx join (values ('ChildAfter'), ('ChildMissed')) v (n) on true;
insert into workflow_versions (client_id, workflow_id, version, definition) select client_id, id, 1, '{}' from workflows where name in ('After', 'Missed', 'ChildAfter', 'ChildMissed');
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id)
  select v.client_id, v.workflow_id, v.id, (select k from fx), 'contact', (select k from fx) from workflow_versions v join workflows w on w.id = v.workflow_id where w.name in ('After', 'Missed');
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, caused_by_enrollment_id)
  select e.client_id, 'manual', 'engine', 'added-by-' || w.name, 'contact', e.contact_id, e.contact_id, e.id from enrollments e join workflows w on w.id = e.workflow_id;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, caused_by_event_id)
  select v.client_id, v.workflow_id, v.id, (select k from fx), 'contact', (select k from fx), x.id
  from workflow_versions v join workflows w on w.id = v.workflow_id join private.automation_events x on x.external_id = 'added-by-' || substr(w.name, 6)
  where w.name like 'Child%';
select is((select array_agg(e.from_call order by x.external_id) from enrollments e join private.automation_events x on x.id = e.caused_by_event_id),
  array[false, true], 'added by After a call: no call carried; added by Missed call: carried (EN32b as before)');

-- ---------------------------------------------------------------- the nightly close of calls out whose end never came (M-2)

insert into calls (client_id, contact_id, provider, provider_call_id, direction, status, answered, created_at)
  select a, k, 'twilio', v.sid, 'out', v.st, v.ans, now() - v.ago from fx
  join (values ('CAstuck1', 'ringing_agent', null::boolean, interval '5 hours'), ('CAstuck2', 'connecting', true, interval '3 hours'),
               ('CAstuck3', 'connecting', null, interval '3 hours'), ('CAyoung1', 'ringing_agent', null, interval '3 hours'),
               ('CAyoung2', 'connecting', true, interval '1 hour')) v (sid, st, ans, ago) on true;
select private.calls_trim();
select results_eq($$select provider_call_id, status, answered from calls where provider_call_id like 'CAstuck%' or provider_call_id like 'CAyoung%' order by provider_call_id$$,
  $$values ('CAstuck1', 'not_connected', false), ('CAstuck2', 'ended', true), ('CAstuck3', 'ended', false), ('CAyoung1', 'ringing_agent', null::boolean),
           ('CAyoung2', 'connecting', true)$$,
  'a call out that reached connecting is ended after 2 hours; one still ringing the cell is not connected after 4 (fix round 2, N-8)');

-- fix round 2, M-7: the one-ringing-call check reads the small index of live calls out
create function pg_temp.check_plan() returns text language plpgsql as $$
declare
  r record;
  v text := '';
begin
  set local enable_seqscan = off;
  for r in execute $q$explain select 1 from public.calls x where x.placed_by = '11111111-1111-1111-1111-111111111111'::uuid and x.direction = 'out'
                     and x.status in ('ringing_agent', 'connecting') and x.created_at > now() - interval '45 seconds'$q$ loop
    v := v || r."QUERY PLAN" || E'\n';
  end loop;
  set local enable_seqscan = on;
  return v;
end;
$$;
select ok(pg_temp.check_plan() like '%calls_out_live_idx%', 'CL008''s check uses calls_out_live_idx');
select is((select indexdef from pg_indexes where indexname = 'calls_out_live_idx'),
  'CREATE INDEX calls_out_live_idx ON public.calls USING btree (placed_by, created_at) WHERE ((direction = ''out''::text) AND (status = ANY (ARRAY[''ringing_agent''::text, ''connecting''::text])))',
  'on (placed_by, created_at), live calls out only');

-- ---------------------------------------------------------------- the functions

select is((select count(*) from pg_proc p
           where p.oid in ('public.call_start(bigint, bigint, bigint, text, boolean, text, text)'::regprocedure, 'public.call_connect(bigint, bigint, text)'::regprocedure,
                           'public.call_outcome_set(bigint, text)'::regprocedure, 'public.call_record(bigint, jsonb)'::regprocedure,
                           'private.enrollment_from_call()'::regprocedure)
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']),
  5::bigint, 'postgres-owned definers with an empty search_path');
select is((select count(*) from pg_proc p where p.oid in ('private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz)'::regprocedure,
                                                           'private.call_preview(public.calls)'::regprocedure)
             and not p.prosecdef and p.proconfig @> array['search_path=""']),
  2::bigint, 'the gate and the preview stay invokers with an empty search_path');
select is((select array_agg(f || ':' || r order by f, r) from unnest(array['anon', 'authenticated', 'service_role']) r,
             unnest(array['public.call_start(bigint, bigint, bigint, text, boolean, text, text)', 'public.call_connect(bigint, bigint, text)', 'public.call_outcome_set(bigint, text)',
                          'public.call_record(bigint, jsonb)', 'private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz)',
                          'private.call_preview(public.calls)', 'private.enrollment_from_call()']) f
           where has_function_privilege(r, f, 'execute')),
  array['public.call_connect(bigint, bigint, text):service_role', 'public.call_outcome_set(bigint, text):authenticated',
        'public.call_record(bigint, jsonb):service_role', 'public.call_start(bigint, bigint, bigint, text, boolean, text, text):authenticated'],
  'members start calls and choose outcomes; only the service role connects and records; the gate, the preview and the trigger are nobody''s');

select * from finish();
rollback;
