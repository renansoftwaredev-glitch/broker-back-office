begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(126);

-- Self-contained, as google_write_back.test.sql: the guard refuses to run outside this file's transaction, then every agency goes (and comes
-- back at the rollback).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R5c-3: each person's own Google Calendar, and Meet links. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1 (m@a.test)   S = staff on A and B (s@a.test, "Sam Staff")   T = staff on A (t@a.test, "Tia Team")
-- D = owner of the demo agency   O = owner of another agency
-- Clients (America/Chicago): A (agency 1; the client's Google connected with calendar events and busy times, account m@a.test), B (agency 1,
-- no Google of its own), Z (the demo agency). A contact "Pat" on each. On A: personal calendars mcal (M), scal (S), tcal (T) and the round
-- robin "rr" (S first, then T; a video call); on B: personal "sb" (S, a video call). Mon to Fri 9 to 5, 60 minutes every 60, no notice.
-- mon: the Monday 7 to 13 days ahead.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'm@a.test', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 's@a.test', '{"full_name": "Sam Staff"}'),
  ('55555555-5555-5555-5555-555555555555', 't@a.test', '{"full_name": "Tia Team"}'),
  ('33333333-3333-3333-3333-333333333333', 'd@z.test', '{}'),
  ('66666666-6666-6666-6666-666666666666', 'o@o.test', '{}');
insert into agencies (name, is_demo) values ('agency-1', false), ('demo', true), ('other', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
    ('demo', '33333333-3333-3333-3333-333333333333', 'owner'),
    ('other', '66666666-6666-6666-6666-666666666666', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone)
  select a.id, v.c, 'America/Chicago'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('demo', 'Z')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('A', '44444444-4444-4444-4444-444444444444'), ('B', '44444444-4444-4444-4444-444444444444'),
               ('A', '55555555-5555-5555-5555-555555555555')) v (n, u) on v.n = c.name;
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone, email) select id, 'Pat', '+15550100', 'pat@example.test' from clients;
set local engine.bulk = off;
insert into connections (client_id, provider, status, scopes, account_ref)
  select c.id, 'google', 'connected', array['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.events.freebusy'], 'm@a.test'
  from clients c where c.name = 'A';

insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select c.id, v.u::uuid, v.s, 'America/Chicago' from clients c
  join (values ('A', '11111111-1111-1111-1111-111111111111', 'm'), ('A', '44444444-4444-4444-4444-444444444444', 's'),
               ('A', '55555555-5555-5555-5555-555555555555', 't'), ('B', '44444444-4444-4444-4444-444444444444', 's'),
               ('Z', '33333333-3333-3333-3333-333333333333', 'd')) v (n, u, s) on v.n = c.name;
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
  select s.client_id, 'Visit ' || s.name, case when c.name = 'B' then 'sb' else s.name || 'cal' end, 'personal', s.owner_user_id, 60, 60, 0, 30,
         case when c.name = 'B' then 'video' else 'in_person' end
  from availability_schedules s join clients c on c.id = s.client_id;
insert into calendars (client_id, name, slug, type, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
  select id, 'Discovery call', 'rr', 'round_robin', 60, 60, 0, 30, 'video' from clients where name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, k.owner_user_id, s.id
  from calendars k join availability_schedules s on s.client_id = k.client_id and s.owner_user_id = k.owner_user_id;
insert into calendar_members (client_id, calendar_id, user_id, schedule_id, priority)
  select k.client_id, k.id, s.owner_user_id, s.id, case when s.name = 's' then 1 else 2 end
  from calendars k join availability_schedules s on s.client_id = k.client_id and s.name in ('s', 't')
  where k.slug = 'rr';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b, (select id from clients where name = 'Z') as z,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon;
create temp table booked (k text primary key, id bigint);
create temp table states (k text primary key, v text);
grant select on fx to authenticated, service_role;
grant select, insert on booked, states to authenticated, service_role;

create function pg_temp.at(p_hour numeric) returns timestamptz language sql as $$
  select ((select mon from fx) + make_interval(mins => (p_hour * 60)::int)) at time zone 'America/Chicago'
$$;
create function pg_temp.cal(p_client bigint, p_slug text) returns bigint language sql as $$ select id from calendars where client_id = p_client and slug = p_slug $$;
create function pg_temp.pat(p_client bigint) returns bigint language sql as $$ select id from contacts where client_id = p_client $$;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from booked where k = p_k $$;
create function pg_temp.sync(p_k text) returns text language sql as $$
  select concat_ws(' ', a.google_sync, a.google_sync_code) from appointments a where a.id = (select id from booked where k = p_k)
$$;
-- the starts p_member is offered on calendar p_cal that Monday, as hours ("14,16")
create function pg_temp.offered(p_cal bigint, p_member uuid) returns text language sql as $$
  select string_agg(extract(hour from s.starts_at at time zone 'America/Chicago')::text, ',' order by s.starts_at)
  from private.calendar_slots_for(p_cal, pg_temp.at(0), pg_temp.at(24), 'America/Chicago', p_member) s where s.starts_at is not null
$$;
-- a busy answer for p_user from p_from to p_to (hours that Monday), from their own Google or the client's
create function pg_temp.busy(p_client bigint, p_user uuid, p_own boolean, p_ranges numeric[]) returns int language sql as $$
  select engine_busy_save(p_client, pg_temp.at(0), pg_temp.at(24),
    jsonb_build_array(jsonb_build_object('user_id', p_user, 'seen', true, 'own', p_own, 'busy',
      coalesce((select jsonb_agg(jsonb_build_object('s', pg_temp.at(p_ranges[i]), 'e', pg_temp.at(p_ranges[i + 1])))
                from generate_series(1, coalesce(array_length(p_ranges, 1), 0), 2) i), '[]'::jsonb))))
$$;
create function pg_temp.held(p_client bigint, p_user uuid) returns text language sql as $$
  select coalesce((select b.busy::text from calendar_busy b where b.client_id = p_client and b.user_id = p_user), 'none')
$$;
grant execute on function pg_temp.at(numeric), pg_temp.cal(bigint, text), pg_temp.pat(bigint), pg_temp.id(text), pg_temp.sync(text), pg_temp.offered(bigint, uuid),
  pg_temp.busy(bigint, uuid, boolean, numeric[]), pg_temp.held(bigint, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- 1. the table, its reader and its grants

select ok((select relrowsecurity from pg_class where oid = 'public.person_google'::regclass), 'person_google has row-level security');
select ok(has_table_privilege('authenticated', 'public.person_google', 'select') and not has_table_privilege('authenticated', 'public.person_google', 'insert')
          and not has_table_privilege('authenticated', 'public.person_google', 'update') and not has_table_privilege('authenticated', 'public.person_google', 'delete'),
  'members may only read it');
select ok(not has_table_privilege('anon', 'public.person_google', 'select'), 'anon reads nothing of it');

-- ---------------------------------------------------------------- 2. the connect is the member's own

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
insert into states select 's', my_google_state_create((select a from fx));
reset role;
select is(char_length((select v from states where k = 's')), 43, 'staff make a state for their own Google');
select is((select provider || ' ' || array_to_string(scopes, ',') || ' ' || user_id from private.oauth_states where state_sha256 = sha256(convert_to((select v from states where k = 's'), 'UTF8'))),
  'my_google calendar 44444444-4444-4444-4444-444444444444', 'bound to them, asking for calendar events');
set local role authenticated;
select throws_ok($$select my_google_state_create((select z from fx))$$, '42501', null, 'not for a client they do not reach');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1","role":"authenticated"}';
select throws_ok($$select my_google_state_create((select a from fx))$$, '42501', null, 'never without MFA');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select throws_ok($$select my_google_state_create((select z from fx))$$, 'EN004', null, 'never a demo client');
-- another member cannot take S's state; S takes it once
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2","role":"authenticated"}';
select is((select count(*) from oauth_state_consume((select v from states where k = 's'))), 0::bigint, 'another member gets nothing for it');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
select is((select provider || ' ' || client_id from oauth_state_consume((select v from states where k = 's'))), 'my_google ' || (select a from fx),
  'staff take their own my_google state back (it is their calendar; no owner needed)');
select is((select count(*) from oauth_state_consume((select v from states where k = 's'))), 0::bigint, 'and only once');
reset role;
-- a Google state for the client's own connection still needs an owner or admin when it is taken
insert into private.oauth_states (state_sha256, user_id, client_id, provider, scopes, expires_at)
values (sha256(convert_to(repeat('x', 43), 'UTF8')), '44444444-4444-4444-4444-444444444444', (select a from fx), 'google', array['calendar'], now() + interval '5 minutes');
set local role authenticated;
select is((select count(*) from oauth_state_consume(repeat('x', 43))), 0::bigint, 'a client connection''s state still needs an owner or admin');
reset role;

-- the callback's store, the service role's only
set local role authenticated;
select throws_ok($$select person_google_connected((select a from fx), '44444444-4444-4444-4444-444444444444', array['https://www.googleapis.com/auth/calendar.events'], 's@gmail.test', 'r1')$$,
  '42501', null, 'members cannot store a connection');
reset role;
set local role service_role;
select throws_ok($$select person_google_connected((select a from fx), '66666666-6666-6666-6666-666666666666', array['https://www.googleapis.com/auth/calendar.events'], 'o@gmail.test', 'r1')$$,
  '42501', null, 'never for someone who does not work on the client');
select throws_ok($$select person_google_connected((select z from fx), '33333333-3333-3333-3333-333333333333', array['https://www.googleapis.com/auth/calendar.events'], 'd@gmail.test', 'r1')$$,
  'EN004', null, 'never a demo client');
select throws_ok($$select person_google_connected((select a from fx), '44444444-4444-4444-4444-444444444444', array['https://www.googleapis.com/auth/gmail.send'], 's@gmail.test', 'r1')$$,
  '22023', null, 'never without calendar events');
reset role;

-- S's calendar busy times came from the client's connection until now
select is(pg_temp.busy((select a from fx), '44444444-4444-4444-4444-444444444444', false, array[12, 13]), 1, 'the client''s connection saves S''s busy times');
set local role service_role;
select lives_ok($$select person_google_connected((select a from fx), '44444444-4444-4444-4444-444444444444',
  array['https://www.googleapis.com/auth/calendar.events'], ' S@Gmail.test ', 'refresh-s-a')$$, 'S connects their own Google on A');
select lives_ok($$select person_google_connected((select b from fx), '44444444-4444-4444-4444-444444444444',
  array['https://www.googleapis.com/auth/calendar.events'], 's@gmail.test', 'refresh-s-b')$$, 'and on B, which has no Google of its own');
select is(person_google_secret_read((select a from fx), '44444444-4444-4444-4444-444444444444'), 'refresh-s-a', 'its token is in Vault, read for one call');
reset role;
select is((select status || ' ' || account_ref from person_google where client_id = (select a from fx) and user_id = '44444444-4444-4444-4444-444444444444'),
  'connected s@gmail.test', 'connected, as the account in lower case');

-- EN497 I1: Google's revoke ends the app's grant for the whole account, so Disconnect revokes only when nothing else holds that account
set local role service_role;
select ok(person_google_account_shared((select a from fx), '44444444-4444-4444-4444-444444444444'), 'S''s account is S''s own Google on B too: shared');
select person_google_connected((select a from fx), '11111111-1111-1111-1111-111111111111', array['https://www.googleapis.com/auth/calendar.events'], 'M@A.test', 'refresh-m');
select ok(person_google_account_shared((select a from fx), '11111111-1111-1111-1111-111111111111'), 'M''s account is the business''s own Google connection: shared');
select person_google_connected((select a from fx), '55555555-5555-5555-5555-555555555555', array['https://www.googleapis.com/auth/calendar.events'], 't.only@gmail.test', 'refresh-t-only');
select ok(not person_google_account_shared((select a from fx), '55555555-5555-5555-5555-555555555555'), 'T''s account is held nowhere else: not shared');
reset role;
update person_google set account_ref = null where client_id = (select a from fx) and user_id = '55555555-5555-5555-5555-555555555555';
set local role service_role;
select ok(person_google_account_shared((select a from fx), '55555555-5555-5555-5555-555555555555'), 'an account not known is never revoked');
reset role;
delete from person_google where user_id in ('11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555');
set local role authenticated;
select throws_ok($$select person_google_account_shared((select a from fx), '44444444-4444-4444-4444-444444444444')$$, '42501', null, 'the check is the service role''s');
reset role;
select is(pg_temp.held((select a from fx), '44444444-4444-4444-4444-444444444444'), 'none', 'the busy times the client''s connection saved for S go');
set local role authenticated;
select throws_ok($$select person_google_secret_read((select a from fx), '44444444-4444-4444-4444-444444444444')$$, '42501', null, 'members never read a token');
reset role;

-- who reads what: S their own row only; nobody else anything of it
set local role authenticated;
select is((select count(*) from person_google), 2::bigint, 'S reads their own rows');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
select is((select count(*) from person_google), 0::bigint, 'the owner reads nothing of S''s Google');
select is((select string_agg(user_id || ' ' || state, ',') from calendar_people_google((select a from fx))), '44444444-4444-4444-4444-444444444444 on',
  'only on or broken, per person, for the people screens');
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2","role":"authenticated"}';
select throws_ok($$select * from calendar_people_google((select a from fx))$$, '42501', null, 'not for a client one does not reach');
reset role;

-- ---------------------------------------------------------------- 3. busy times, per person (and C209)

select ok(private.person_busy_on((select a from fx), '44444444-4444-4444-4444-444444444444'), 'S''s busy times count through their own Google');
select ok(private.person_busy_on((select b from fx), '44444444-4444-4444-4444-444444444444'), 'also on a client with no Google of its own');
select ok(private.person_busy_on((select a from fx), '55555555-5555-5555-5555-555555555555'), 'T''s through the client''s connection, as before');
select ok(not private.person_busy_on((select b from fx), '55555555-5555-5555-5555-555555555555'), 'nobody''s with neither');
set local role service_role;
select is((select string_agg(email || ' ' || own::text, ',' order by email) from engine_busy_people((select a from fx))),
  'm@a.test false,s@a.test true,t@a.test false', 'whom to ask: S through their own Google, the others through the client''s');
select is((select string_agg(email || ' ' || own::text, ',') from engine_busy_people((select b from fx))), 's@a.test true', 'on B, S alone');
-- an answer is saved from the person's source only
select is(pg_temp.busy((select a from fx), '44444444-4444-4444-4444-444444444444', false, array[14, 15]), 0, 'the client''s connection no longer saves S''s');
select is(pg_temp.busy((select a from fx), '55555555-5555-5555-5555-555555555555', true, array[14, 15]), 0, 'nor anyone''s own Google T has none of');
select is(pg_temp.busy((select a from fx), '44444444-4444-4444-4444-444444444444', true, array[14, 15]), 1, 'S''s own Google saves S''s');
reset role;

-- S's busy hour blocks S's slots only: on the round robin T is still offered 14:00, and a booking then goes to T
select is(pg_temp.offered(pg_temp.cal((select a from fx), 'scal'), null), '9,10,11,12,13,15,16', 'S''s own calendar: 14:00 is busy');
select is(pg_temp.offered(pg_temp.cal((select a from fx), 'rr'), '55555555-5555-5555-5555-555555555555'), '9,10,11,12,13,14,15,16', 'T keeps every start');
select is(pg_temp.offered(pg_temp.cal((select a from fx), 'rr'), '44444444-4444-4444-4444-444444444444'), '9,10,11,12,13,15,16', 'S is not offered 14:00 on the round robin');
set local role service_role;
insert into booked select 'rr14', appointment_book(pg_temp.cal((select a from fx), 'rr'), pg_temp.at(14), p_new => '{"name": "Lee Page", "email": "lee@example.test"}', p_booked_via => 'booking_page');
insert into booked select 'rr16', appointment_book(pg_temp.cal((select a from fx), 'rr'), pg_temp.at(16), p_new => '{"name": "Kim Page", "email": "kim@example.test"}', p_booked_via => 'booking_page');
reset role;
select is((select assigned_user_id::text from appointments where id = pg_temp.id('rr14')), '55555555-5555-5555-5555-555555555555', 'round robin skips S, busy at 14:00: T takes it');
select is((select assigned_user_id::text from appointments where id = pg_temp.id('rr16')), '44444444-4444-4444-4444-444444444444', 'and S, first in line, takes 16:00');

-- C209: S's own booking at 10:00, and Google's copy of it in S's busy times, never blocks a move onto an overlapping time or counts twice
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
insert into booked select 's10', appointment_book(pg_temp.cal((select a from fx), 'scal'), pg_temp.at(10), pg_temp.pat((select a from fx)));
reset role;
set local role service_role;
select is(pg_temp.busy((select a from fx), '44444444-4444-4444-4444-444444444444', true, array[10, 11, 14, 15]), 1, 'Google answers 10:00 (the copy) and 14:00 busy');
reset role;
select is(pg_temp.held((select a from fx), '44444444-4444-4444-4444-444444444444'),
  '{["' || pg_temp.at(14) || '","' || pg_temp.at(15) || '")}', 'C209: the copy of S''s own booking is left out; 14:00 is kept');
update calendars set slot_interval_min = 30 where id = pg_temp.cal((select a from fx), 'scal');
set local role authenticated;
select lives_ok($$select appointment_move(pg_temp.id('s10'), pg_temp.at(10.5))$$, 'C209: S moves the booking half an hour onto its own copy (no BK023)');
reset role;
update calendars set slot_interval_min = 60 where id = pg_temp.cal((select a from fx), 'scal');
-- the booking's Google event, cancelled but not yet removed from Google, is left out too
update appointments set status = 'cancelled', google_sync = 'pending' where id = pg_temp.id('s10');
set local role service_role;
select is(pg_temp.busy((select a from fx), '44444444-4444-4444-4444-444444444444', true, array[10.5, 11.5]), 1, 'Google still shows the cancelled booking');
reset role;
select is(pg_temp.held((select a from fx), '44444444-4444-4444-4444-444444444444'), '{}', 'C209: a cancel waiting for its event to go counts as held');
update appointments set google_sync = 'synced' where id = pg_temp.id('s10');
set local role service_role;
select is(pg_temp.busy((select a from fx), '44444444-4444-4444-4444-444444444444', true, array[10.5, 11.5]), 1, 'once removed, Google''s answer is the truth again');
reset role;
select is(pg_temp.held((select a from fx), '44444444-4444-4444-4444-444444444444'),
  '{["' || pg_temp.at(10.5) || '","' || pg_temp.at(11.5) || '")}', 'a time still busy in Google after the cancel blocks');

-- Google stops S's own token on A: S's busy times count for nothing (in-app hours only) until S connects again
set local role service_role;
select ok(person_google_failed((select a from fx), '44444444-4444-4444-4444-444444444444', 'GOOGLE_AUTH_REVOKED'), 'Google stopped S''s own Google on A');
select throws_ok($$select person_google_failed((select a from fx), '44444444-4444-4444-4444-444444444444', 'not a code')$$, '22023', null, 'a code only');
select is(person_google_secret_read((select a from fx), '44444444-4444-4444-4444-444444444444'), null, 'no token while it is broken');
reset role;
select ok(not private.person_busy_on((select a from fx), '44444444-4444-4444-4444-444444444444'), 'S''s busy times no longer count');
select is(pg_temp.offered(pg_temp.cal((select a from fx), 'scal'), null), '9,10,11,12,13,14,15', 'and S is offered on in-app hours (the 16:00 booking aside)');
set local role service_role;
select is(pg_temp.busy((select a from fx), '44444444-4444-4444-4444-444444444444', true, array[9, 10]), 0, 'an answer from a broken own Google is not saved');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
insert into booked select 's13', appointment_book(pg_temp.cal((select a from fx), 'scal'), pg_temp.at(13), pg_temp.pat((select a from fx)));
reset role;
update appointments set google_event_id = 'trb7a13', google_event_user = '44444444-4444-4444-4444-444444444444', google_sync = 'synced' where id = pg_temp.id('s13');
update appointments set status = 'cancelled' where id = pg_temp.id('s13');
select is(pg_temp.sync('s13'), 'off NO_GOOGLE', 'cancelled while S''s own Google is broken: its event cannot be reached, so nothing is queued');
-- EN497 I2: one deleted (with its contact) meanwhile keeps its delete for S's calendar, a day later [A], until S connects again or leaves
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
insert into booked select 'g15', appointment_book(pg_temp.cal((select a from fx), 'scal'), pg_temp.at(15), pg_temp.pat((select a from fx)));
reset role;
update appointments set google_event_id = 'trb7a15', google_event_user = '44444444-4444-4444-4444-444444444444', google_sync = 'synced' where id = pg_temp.id('g15');
delete from appointments where id = pg_temp.id('g15');
set local role service_role;
select is((select count(*) from google_events_claim(10, pg_temp.id('g15'))), 0::bigint, 'its delete waits: S''s calendar cannot be reached now');
reset role;
select ok((select gone and gone_event_user = '44444444-4444-4444-4444-444444444444' and due_at > now() + interval '23 hours' from private.google_event_jobs where appointment_id = pg_temp.id('g15')),
  'EN497 I2: kept for a day later, not dropped');
set local role service_role;
select is((select string_agg(email, ',' order by email) from engine_busy_people((select a from fx))), 'm@a.test,t@a.test', 'nobody reads S on A while it is broken');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is((select state from calendar_people_google((select a from fx)) where user_id = '44444444-4444-4444-4444-444444444444'), 'broken', 'the people screens read broken');
reset role;
-- the client's switch off turns everyone's off, their own Google too
update clients set calendar_google_busy = false where id = (select b from fx);
select ok(not private.person_busy_on((select b from fx), '44444444-4444-4444-4444-444444444444'), 'the client''s "Block busy times from Google" off: off for S too');
update clients set calendar_google_busy = true where id = (select b from fx);

-- on B (no Google of the client's) S's own busy hour at 11:00: S's own booking then is refused (BK023, google_busy_at), and a visit with no
-- calendar cannot be given to S then (BK026, appointment_reassign)
set local role service_role;
select is(pg_temp.busy((select b from fx), '44444444-4444-4444-4444-444444444444', true, array[11, 12]), 1, 'S''s own Google on B saves S''s busy hour');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_book(pg_temp.cal((select b from fx), 'sb'), pg_temp.at(11), pg_temp.pat((select b from fx)))$$, 'BK023', null,
  'S cannot book their own calendar over their own Google''s busy hour, on a client with no Google of its own');
reset role;
with x as (
  insert into appointments (client_id, contact_id, title, starts_at, ends_at, assigned_user_id)
  values ((select b from fx), pg_temp.pat((select b from fx)), 'Walk-in', pg_temp.at(11), pg_temp.at(12), '11111111-1111-1111-1111-111111111111') returning id)
insert into booked select 'walkin', id from x;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_reassign(pg_temp.id('walkin'), '44444444-4444-4444-4444-444444444444')$$, 'BK026', null,
  'a visit with no calendar is not given to S at a time busy in their own Google');
reset role;

-- ---------------------------------------------------------------- 4. the own poll

set local role service_role;
select is((select string_agg(client_id || ' ' || user_id || ' ' || days, ',') from engine_person_google_claim(10)),
  (select b from fx) || ' 44444444-4444-4444-4444-444444444444 31', 'S on B is due (A is broken), with the window in days');
select is((select count(*) from engine_person_google_claim(10)), 0::bigint, 'leased: not claimed twice');
select ok(engine_person_google_done((select b from fx), '44444444-4444-4444-4444-444444444444',
  (select poll_locked_until from person_google where client_id = (select b from fx) and user_id = '44444444-4444-4444-4444-444444444444')), 'done under the lease');
select ok(not engine_person_google_done((select b from fx), '44444444-4444-4444-4444-444444444444', now()), 'never under another lease');
reset role;
select ok((select next_poll_at > now() + interval '4 minutes' from person_google where client_id = (select b from fx) and user_id = '44444444-4444-4444-4444-444444444444'),
  'the next read in about 5 minutes');
update person_google set next_poll_at = now() - interval '1 minute' where client_id = (select b from fx);
update clients set calendar_google_busy = false where id = (select b from fx);
set local role service_role;
select is((select count(*) from engine_person_google_claim(10)), 0::bigint, 'the business''s busy times switch off: its people''s own Google is not read');
reset role;
update clients set calendar_google_busy = true where id = (select b from fx);
-- O of another agency, with a row and hours of their own on B as only a direct write could leave them
insert into person_google (client_id, user_id) values ((select b from fx), '66666666-6666-6666-6666-666666666666');
insert into availability_schedules (client_id, owner_user_id, name, timezone) values ((select b from fx), '66666666-6666-6666-6666-666666666666', 'o', 'America/Chicago');
set local role service_role;
select is((select string_agg(user_id::text, ',') from engine_person_google_claim(10)), '44444444-4444-4444-4444-444444444444',
  'someone who does not work on the client is never read');
reset role;
delete from person_google where user_id = '66666666-6666-6666-6666-666666666666';
update person_google set poll_locked_until = null where client_id = (select b from fx);
set local role authenticated;
select throws_ok($$select * from engine_person_google_claim(1)$$, '42501', null, 'the claim is the engine''s');
reset role;

-- ---------------------------------------------------------------- 5. write-back to the person's own calendar, and Meet links

-- S's booking on B (no client Google) goes to S's own calendar; T's on A to the client's; S's on A waits while S's own is broken (off)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
insert into booked select 'sb', appointment_book(pg_temp.cal((select b from fx), 'sb'), pg_temp.at(9), pg_temp.pat((select b from fx)));
insert into booked select 'sa', appointment_book(pg_temp.cal((select a from fx), 'scal'), pg_temp.at(9), pg_temp.pat((select a from fx)));
reset role;
select is(pg_temp.sync('sb'), 'pending', 'S''s booking on a client with no Google waits for S''s own Google');
select is(pg_temp.sync('sa'), 'off NO_GOOGLE', 'S''s own Google stopped: off until S connects again (never the client''s meanwhile)');
update clients set calendar_google_invite = true where id = (select b from fx); -- the invite on: still never a guest of their own event
set local role service_role;
select is((select string_agg(concat_ws(' ', (appointment_id = pg_temp.id('sb'))::text, writer, own::text, (person_email is null)::text, video::text, target_on::text), ',')
           from google_events_claim(10, pg_temp.id('sb'))),
  'true 44444444-4444-4444-4444-444444444444 true true true true', 'claimed by itself: S''s own calendar takes it, a video booking (a Meet link)');
select is((select count(*) from google_events_claim(10, pg_temp.id('rr14'))), 1::bigint, 'one appointment''s job alone');
reset role;
set local role authenticated;
select throws_ok($$select * from google_events_claim(1)$$, '42501', null, 'the claim is the engine''s alone');
reset role;
-- the job is done with S's calendar and the Meet link Google made (its lease read first: the queue is private)
create function pg_temp.lock(p_k text) returns timestamptz language sql security definer as $$
  select locked_until from private.google_event_jobs where appointment_id = (select id from booked where k = p_k)
$$;
grant execute on function pg_temp.lock(text) to service_role;
set local role service_role;
select ok(google_event_done((select b from fx), pg_temp.id('sb'), pg_temp.lock('sb'), 1, 'synced',
  'trb1a2', p_event_user => '44444444-4444-4444-4444-444444444444', p_meeting_url => 'https://meet.google.com/abc-defg-hij'), 'done: in S''s calendar, with its Meet link');
select throws_ok($$select google_event_done((select b from fx), pg_temp.id('sb'), now(), 1, 'synced', 'trb1a2', p_meeting_url => 'https://evil.test/abc')$$, '22023', null,
  'a link that is not Google Meet''s is refused');
reset role;
select is((select concat_ws(' ', google_sync, google_event_user, meeting_url) from appointments where id = pg_temp.id('sb')),
  'synced 44444444-4444-4444-4444-444444444444 https://meet.google.com/abc-defg-hij', 'kept on the appointment: whose calendar, and the link');
-- a move keeps the link: the job comes back, and a done without a link keeps the one made
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select appointment_move(pg_temp.id('sb'), pg_temp.at(10));
reset role;
set local role service_role;
select is((select concat_ws(' ', event_id, event_user, meeting_url) from google_events_claim(10, pg_temp.id('sb'))),
  'trb1a2 44444444-4444-4444-4444-444444444444 https://meet.google.com/abc-defg-hij', 'the move is patched in S''s calendar, link and all');
select ok(google_event_done((select b from fx), pg_temp.id('sb'), pg_temp.lock('sb'), 1, 'synced',
  'trb1a2', p_event_user => '44444444-4444-4444-4444-444444444444'), 'done with no new link');
reset role;
select is((select meeting_url from appointments where id = pg_temp.id('sb')), 'https://meet.google.com/abc-defg-hij', 'moves keep the same link');

-- EN497 M1: the change link's view names the booking's Meet link (the moved step and its calendar file)
insert into private.booking_changes (appointment_id, client_id, token_hash) values (pg_temp.id('sb'), (select b from fx), sha256('sb-change'::bytea));
set local role service_role;
select is(booking_change_view(sha256('sb-change'::bytea)) ->> 'meeting', 'https://meet.google.com/abc-defg-hij', 'EN497 M1: the change link''s view has the Meet link');
reset role;

-- EN497 M2: a video calendar that holds its own meeting link gets no Meet
update calendars set location_text = ' https://zoom.example.test/j/123 ' where id = pg_temp.cal((select b from fx), 'sb');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select appointment_move(pg_temp.id('sb'), pg_temp.at(12));
reset role;
set local role service_role;
select is((select video::text from google_events_claim(10, pg_temp.id('sb'))), 'false', 'EN497 M2: a calendar with its own link: no Meet asked for');
select google_event_done((select b from fx), pg_temp.id('sb'), pg_temp.lock('sb'), 1, 'synced', 'trb1a2', p_event_user => '44444444-4444-4444-4444-444444444444');
reset role;
update calendars set location_text = 'Join from the link we send' where id = pg_temp.cal((select b from fx), 'sb');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select appointment_move(pg_temp.id('sb'), pg_temp.at(10));
reset role;
set local role service_role;
select is((select video::text from google_events_claim(10, pg_temp.id('sb'))), 'true', 'words that are no link: a Meet as before');
select google_event_done((select b from fx), pg_temp.id('sb'), pg_temp.lock('sb'), 1, 'synced', 'trb1a2', p_event_user => '44444444-4444-4444-4444-444444444444');
reset role;
update calendars set location_text = null where id = pg_temp.cal((select b from fx), 'sb');

-- Ruling EN499 (1): one rule for a fixed meeting link, the code's (booking/words.ts meetingLink): every edge decides the same way
select is(private.meeting_link(E'https://zoom.example.test/j/1\n'), 'https://zoom.example.test/j/1', 'EN499: a trailing newline is trimmed');
select is(private.meeting_link(E'\t https://zoom.example.test/j/1 \r\n'), 'https://zoom.example.test/j/1', 'EN499: all whitespace around it is trimmed');
select is(private.meeting_link('HTTPS://Zoom.Example.test/j/1'), 'HTTPS://Zoom.Example.test/j/1', 'EN499: https in any case');
select is(private.meeting_link('https://1.2.3.999/x'), null, 'EN499: a link the URL parser refuses is no link');
select is(private.meeting_link('https://zoom example.test/j'), null, 'EN499: nor one with a space');
update calendars set location_text = E'HTTPS://zoom.example.test/j/1\n' where id = pg_temp.cal((select b from fx), 'sb');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select appointment_move(pg_temp.id('sb'), pg_temp.at(12));
reset role;
set local role service_role;
select is((select video::text from google_events_claim(10, pg_temp.id('sb'))), 'false', 'EN499: "HTTPS://…" with a trailing newline is the calendar''s own link: no Meet');
select google_event_done((select b from fx), pg_temp.id('sb'), pg_temp.lock('sb'), 1, 'synced', 'trb1a2', p_event_user => '44444444-4444-4444-4444-444444444444');
reset role;
update calendars set location_text = 'https://1.2.3.999/x' where id = pg_temp.cal((select b from fx), 'sb');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select appointment_move(pg_temp.id('sb'), pg_temp.at(10));
reset role;
set local role service_role;
select is((select video::text from google_events_claim(10, pg_temp.id('sb'))), 'true', 'EN499: an unparseable one is no link: a Meet');
select google_event_done((select b from fx), pg_temp.id('sb'), pg_temp.lock('sb'), 1, 'synced', 'trb1a2', p_event_user => '44444444-4444-4444-4444-444444444444');
reset role;
update calendars set location_text = null where id = pg_temp.cal((select b from fx), 'sb');

-- S connects again on A: S's bookings ahead there are queued for S's own calendar, among them the round robin one now in the client's
update appointments set google_event_id = 'trb9a9', google_event_user = null, google_sync = 'synced' where id = pg_temp.id('rr16');
delete from private.google_event_jobs where appointment_id = pg_temp.id('rr16');
set local role service_role;
select person_google_connected((select a from fx), '44444444-4444-4444-4444-444444444444', array['https://www.googleapis.com/auth/calendar.events'], 's@gmail.test', 'refresh-s-a2');
select is((select string_agg(concat_ws(' ', event_id, coalesce(event_user::text, 'client'), writer, holder_on::text, target_on::text), ',') from google_events_claim(10, pg_temp.id('rr16'))),
  'trb9a9 client 44444444-4444-4444-4444-444444444444 true true', 'a reconnect moves the event from the client''s calendar to S''s');
reset role;
select is(pg_temp.sync('sa'), 'pending', 'and S''s booking that was off goes to S''s calendar now');
select is(pg_temp.sync('s13'), 'pending', 'EN497 I2: the visit cancelled while it was broken is queued too, so its event leaves S''s calendar');
select ok((select due_at <= now() from private.google_event_jobs where appointment_id = pg_temp.id('g15')), 'EN497 I2: and the kept delete is due now');
set local role service_role;
select is((select concat_ws(' ', status, event_id, event_user, holder_on::text) from google_events_claim(10, pg_temp.id('g15'))),
  'cancelled trb7a15 44444444-4444-4444-4444-444444444444 true', 'claimed as a delete from S''s calendar');
reset role;

-- given to T (the client's calendar): the claim says it is held in S's and goes to the client's
update appointments set google_event_id = 'trb9a9', google_event_user = '44444444-4444-4444-4444-444444444444', google_sync = 'synced' where id = pg_temp.id('rr16');
delete from private.google_event_jobs where appointment_id = pg_temp.id('rr16');
update appointments set assigned_user_id = '55555555-5555-5555-5555-555555555555' where id = pg_temp.id('rr16');
set local role service_role;
select is((select concat_ws(' ', event_user, coalesce(writer::text, 'client'), holder_on::text, target_on::text, own::text) from google_events_claim(10, pg_temp.id('rr16'))),
  '44444444-4444-4444-4444-444444444444 client true true false', 'given to T: from S''s calendar to the client''s');
reset role;

-- given to someone with no Google at all (on B, nobody but S has any; here a booking of B given to the owner M, who has none): the event
-- is still removed from S's calendar, then the appointment is off
update appointments set assigned_user_id = '11111111-1111-1111-1111-111111111111' where id = pg_temp.id('sb');
select is(pg_temp.sync('sb'), 'pending', 'given to M (no Google on B): queued so S''s calendar loses it');
set local role service_role;
select is((select concat_ws(' ', event_user, coalesce(writer::text, 'none'), holder_on::text, target_on::text) from google_events_claim(10, pg_temp.id('sb'))),
  '44444444-4444-4444-4444-444444444444 none true false', 'the claim: remove it from S''s calendar, write it nowhere');
reset role;

-- a tombstone keeps whose calendar held the event
delete from appointments where id = pg_temp.id('sb');
select is((select gone_event_id || ' ' || gone_event_user from private.google_event_jobs where appointment_id = pg_temp.id('sb')),
  'trb1a2 44444444-4444-4444-4444-444444444444', 'deleted with its contact: removed from S''s calendar by its id');

-- S disconnects their own Google on B, then on A: their bookings ahead go back to the client's calendar (A) or nowhere (B)
set local role service_role;
select person_google_connected((select a from fx), '55555555-5555-5555-5555-555555555555', array['https://www.googleapis.com/auth/calendar.events'], 't@gmail.test', 'refresh-t0');
reset role;
-- S's booking at 9:00 on A, written to S's own calendar meanwhile (its job done)
delete from private.google_event_jobs where appointment_id = pg_temp.id('sa');
update appointments set google_sync = 'synced', google_event_id = 'trb5a5', google_event_user = '44444444-4444-4444-4444-444444444444' where id = pg_temp.id('sa');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select ok(my_google_disconnect((select a from fx)), 'S disconnects their own Google on A');
select ok(not my_google_disconnect((select a from fx)), 'once');
reset role;
select is((select count(*) from person_google where client_id = (select b from fx) and user_id = '44444444-4444-4444-4444-444444444444'), 1::bigint,
  'only that client''s: S''s own Google on B stays');
select is((select count(*) from person_google where client_id = (select a from fx) and user_id = '55555555-5555-5555-5555-555555555555'), 1::bigint,
  'and only their own: T''s on A stays');
delete from person_google where client_id = (select a from fx) and user_id = '55555555-5555-5555-5555-555555555555';
select is((select count(*) from vault.secrets where name = private.person_google_secret_name((select a from fx), '44444444-4444-4444-4444-444444444444')), 0::bigint,
  'its token goes from Vault');
select is(pg_temp.held((select a from fx), '44444444-4444-4444-4444-444444444444'), 'none', 'with the busy times read through it');
select is(pg_temp.sync('sa'), 'pending', 'S''s booking ahead goes back to the client''s calendar');
set local role service_role;
select is((select coalesce(writer::text, 'client') || ' ' || own::text from google_events_claim(10, pg_temp.id('sa'))), 'client false', 'to the client''s, as before');
reset role;

-- ---------------------------------------------------------------- 6. a broken own Google: one email a day, to that person

update agencies set alert_client_id = (select a from fx) where name = 'agency-1';
insert into messaging_settings (client_id, email_provider) values ((select a from fx), 'resend')
  on conflict (client_id) do update set email_provider = 'resend';
set local role service_role;
select person_google_connected((select a from fx), '55555555-5555-5555-5555-555555555555', array['https://www.googleapis.com/auth/calendar.events'], 't@gmail.test', 'refresh-t');
select person_google_failed((select a from fx), '55555555-5555-5555-5555-555555555555', 'GOOGLE_AUTH_REVOKED');
select is((select string_agg(client_id || ' ' || user_id, ',') from engine_person_google_alerts_due()), (select a from fx) || ' 55555555-5555-5555-5555-555555555555',
  'T is told their own Google on A stopped');
select ok(engine_person_google_alert_sent((select a from fx), '55555555-5555-5555-5555-555555555555'), 'claimed for today');
select ok(not engine_person_google_alert_sent((select a from fx), '55555555-5555-5555-5555-555555555555'), 'once a day');
select is((select count(*) from engine_person_google_alerts_due()), 0::bigint, 'nobody else to tell today');
reset role;

-- T leaves A: their own Google there goes, token and all
delete from client_assignments where user_id = '55555555-5555-5555-5555-555555555555';
select is((select count(*) from person_google where user_id = '55555555-5555-5555-5555-555555555555'), 0::bigint, 'someone who leaves the client loses their own Google there');
select is((select count(*) from vault.secrets where name = private.person_google_secret_name((select a from fx), '55555555-5555-5555-5555-555555555555')), 0::bigint,
  'with its token');

-- ---------------------------------------------------------------- 7. the client connection's busy times leave people with their own alone

set local role service_role;
select person_google_connected((select a from fx), '44444444-4444-4444-4444-444444444444', array['https://www.googleapis.com/auth/calendar.events'], 's@gmail.test', 'refresh-s-a3');
select is(pg_temp.busy((select a from fx), '44444444-4444-4444-4444-444444444444', true, array[15, 16]), 1, 'S''s own Google saves S''s busy hour');
reset role;
update connections set scopes = array['https://www.googleapis.com/auth/calendar.events'] where client_id = (select a from fx) and provider = 'google';
select is((select count(*) from private.google_busy_broken() where client_id = (select a from fx)), 0::bigint,
  'the client''s connection without busy times: S''s own busy times never make it read as stopped');
delete from connections where client_id = (select a from fx) and provider = 'google';
select isnt(pg_temp.held((select a from fx), '44444444-4444-4444-4444-444444444444'), 'none', 'Disconnecting the client''s Google keeps S''s own busy times');

-- ---------------------------------------------------------------- 8. hygiene

select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('google_events_claim', 'google_event_done', 'engine_busy_people', 'engine_busy_save', 'oauth_state_consume',
                                                      'appointment_reassign', 'my_google_state_create', 'person_google_connected')), 8::bigint, 'one signature each');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname, p.proname) in (('public', 'my_google_state_create'), ('public', 'person_google_connected'), ('public', 'person_google_secret_read'),
                                            ('public', 'person_google_failed'), ('public', 'my_google_disconnect'), ('public', 'calendar_people_google'),
                                            ('private', 'person_busy_on'), ('public', 'engine_person_google_claim'), ('public', 'engine_person_google_done'),
                                            ('public', 'engine_person_google_alerts_due'), ('public', 'engine_person_google_alert_sent'), ('private', 'google_writer'),
                                            ('private', 'google_write_off_for'), ('private', 'google_holder_on'), ('private', 'person_google_backfill'),
                                            ('private', 'person_google_changed'), ('private', 'person_google_forget'), ('private', 'person_google_secret_name'),
                                            ('public', 'google_events_claim'), ('public', 'google_event_done'), ('public', 'person_google_account_shared'),
                                            ('public', 'booking_change_view'), ('private', 'meeting_link'))
             and p.prosecdef and p.proconfig @> array['search_path=""']), 23::bigint, 'every new function: security definer, an empty search_path');
select ok(not has_function_privilege('authenticated', 'public.google_events_claim(int, bigint)', 'execute')
          and not has_function_privilege('anon', 'public.my_google_state_create(bigint)', 'execute')
          and not has_function_privilege('authenticated', 'public.engine_person_google_alerts_due()', 'execute')
          and has_function_privilege('authenticated', 'public.my_google_disconnect(bigint)', 'execute'), 'grants as stated');

select * from finish();
rollback;
