begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(85);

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

-- Task R5b-1: Google busy times block booking slots. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1 (m@a.test)   S = staff of agency 1, assigned to A (S@A.test, with hours of their own, on no calendar)
-- O = owner of agency 2
-- Client A (agency 1, America/Chicago) and C (agency 2), back-dated one day; a contact on A; A's Google connection (connected, with the
-- busy scope) unless a test changes it. Schedules on A: sm (M, Chicago, Mon to Fri 9 to 5), sd (M, Chicago, Sundays 0 to 6), ss (S).
-- Calendars on A: cal (personal, M on sm, 60 min every 30, notice 0, 365 days ahead), dst (personal, M on sd, 60 every 60, 365 days ahead).
-- mon is the Monday 7 to 13 days ahead; dst the next day in America/Chicago that is not 24 hours long.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@a.test'),
  ('44444444-4444-4444-4444-444444444444', 'S@A.test'),
  ('33333333-3333-3333-3333-333333333333', 'o@c.test');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, 'Pat' from clients;
set local engine.bulk = off;
insert into connections (client_id, provider, status, scopes)
  select id, 'google', 'connected', array['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.events.freebusy']
  from clients where name = 'A';

insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select c.id, v.u::uuid, v.n, 'America/Chicago' from clients c,
    (values ('11111111-1111-1111-1111-111111111111', 'sm'), ('11111111-1111-1111-1111-111111111111', 'sd'),
            ('44444444-4444-4444-4444-444444444444', 'ss')) v (u, n)
  where c.name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d where s.name in ('sm', 'ss')
  union all select s.client_id, s.id, 0, '00:00', '06:00' from availability_schedules s where s.name = 'sd';
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select c.id, v.n, v.n, 'personal', '11111111-1111-1111-1111-111111111111', 60, v.i, 0, v.ahead from clients c,
    (values ('cal', 30, 365), ('dst', 60, 365)) v (n, i, ahead)
  where c.name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id
  from calendars k join availability_schedules s on s.client_id = k.client_id
  where (k.slug, s.name) in (('cal', 'sm'), ('dst', 'sd'));

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from contacts where client_id = (select id from clients where name = 'A')) as ka,
       (select id from calendars where slug = 'cal') as cal, (select id from calendars where slug = 'dst') as dst_cal,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon,
       (select min(d::date) from generate_series(current_date + 1, current_date + 366, interval '1 day') d
        where ((d::date + 1)::timestamp at time zone 'America/Chicago') - (d::date::timestamp at time zone 'America/Chicago') <> interval '24 hours') as dst;
grant select on fx to authenticated, service_role;

create function pg_temp.at(p_day date, p_time time) returns timestamptz language sql as $$ select (p_day + p_time) at time zone 'America/Chicago' $$;
create function pg_temp.slots(p_cal bigint, p_day date) returns setof timestamptz language sql as $$
  select f.starts_at from private.calendar_slots_for(p_cal, p_day::timestamp at time zone 'America/Chicago', (p_day + 1)::timestamp at time zone 'America/Chicago',
                                                     'America/Chicago') f
  where f.starts_at is not null
$$;
create function pg_temp.reason(p_cal bigint, p_day date) returns text language sql as $$
  select string_agg(f.reason, '; ') from private.calendar_slots_for(p_cal, p_day::timestamp at time zone 'America/Chicago', (p_day + 1)::timestamp at time zone 'America/Chicago',
                                                                    'America/Chicago') f
  where f.reason is not null
$$;
create function pg_temp.local(p_at timestamptz) returns time language sql as $$ select (p_at at time zone 'America/Chicago')::time $$;
-- M busy in Google from p_from to p_to (added to what is there)
create function pg_temp.busy(p_from timestamptz, p_to timestamptz) returns void language sql as $$
  insert into calendar_busy (client_id, user_id, busy, seen) select fx.a, '11111111-1111-1111-1111-111111111111', tstzmultirange(tstzrange(p_from, p_to)), true from fx
  on conflict (client_id, user_id) do update set busy = calendar_busy.busy + excluded.busy
$$;
grant execute on function pg_temp.slots(bigint, date), pg_temp.reason(bigint, date) to authenticated, service_role;

-- ---------------------------------------------------------------- the table: members read, nobody but the service role writes

select pg_temp.busy(pg_temp.at((select mon from fx), '11:00'), pg_temp.at((select mon from fx), '12:00'));
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from calendar_busy), 1::bigint, 'a member reads their client''s busy ranges');
select throws_ok($$insert into calendar_busy (client_id, user_id) select a, '44444444-4444-4444-4444-444444444444' from fx$$, '42501', null,
  'a member cannot add busy ranges');
select throws_ok($$update calendar_busy set busy = '{}'$$, '42501', null, 'a member cannot change them');
select throws_ok($$delete from calendar_busy$$, '42501', null, 'a member cannot delete them');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1","role":"authenticated"}';
select is((select count(*) from calendar_busy), 0::bigint, 'without MFA, none');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select is((select count(*) from calendar_busy), 0::bigint, 'another agency''s owner reads none');
reset role;
select ok(not has_function_privilege('authenticated', 'public.engine_busy_save(bigint, timestamptz, timestamptz, jsonb)', 'execute')
          and not has_function_privilege('authenticated', 'public.engine_busy_people(bigint, bigint)', 'execute')
          and not has_function_privilege('authenticated', 'public.engine_busy_alerts_due()', 'execute')
          and not has_function_privilege('authenticated', 'public.engine_busy_alert_sent(bigint)', 'execute')
          and not has_function_privilege('anon', 'public.engine_busy_save(bigint, timestamptz, timestamptz, jsonb)', 'execute'),
  'members and anon cannot call the engine''s busy functions');
select ok(has_function_privilege('service_role', 'public.engine_busy_save(bigint, timestamptz, timestamptz, jsonb)', 'execute')
          and has_function_privilege('service_role', 'public.engine_busy_people(bigint, bigint)', 'execute')
          and has_function_privilege('service_role', 'public.engine_busy_alerts_due()', 'execute')
          and has_function_privilege('service_role', 'public.engine_busy_alert_sent(bigint)', 'execute'),
  'the service role can');
select ok(not has_function_privilege('authenticated', 'private.google_busy_on(bigint)', 'execute')
          and not has_function_privilege('service_role', 'private.google_busy_at(public.calendars, uuid, timestamptz, interval)', 'execute')
          and not has_function_privilege('authenticated', 'private.google_busy_broken()', 'execute'),
  'the private helpers are nobody''s to call');
select ok((select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
           from pg_proc p where p.proname in ('google_busy_on', 'google_busy_at', 'google_busy_broken', 'engine_busy_people', 'engine_busy_save',
                                               'engine_busy_alerts_due', 'engine_busy_alert_sent', 'calendar_slots_for', 'appointment_book', 'appointment_move', 'health_check')),
  'every function made or re-created here is a definer with an empty search_path');
select is((select count(*) from pg_proc where proname in ('calendar_slots_for', 'appointment_book', 'appointment_move')), 3::bigint, 'no overloads');

-- ---------------------------------------------------------------- the slot engine

select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 12::bigint,
  'busy 11 to 12 in Google takes the starts that overlap it, like an appointment: 10:30, 11:00, 11:30');
select ok((select array['10:00'::time, '12:00'::time] <@ array_agg(pg_temp.local(s)) from pg_temp.slots((select cal from fx), (select mon from fx)) s),
  'a start that ends as the busy time begins, and one that starts as it ends, are free');
update calendars set buffer_before_min = 30, buffer_after_min = 30 where slug = 'cal';
select is((select array_agg(pg_temp.local(s) order by s) from pg_temp.slots((select cal from fx), (select mon from fx)) s),
  array['13:00', '13:30', '14:00', '14:30', '15:00', '15:30']::time[],
  'buffers: busy time is widened by both buffers, exactly as an appointment is');
update calendars set buffer_before_min = 0, buffer_after_min = 0 where slug = 'cal';
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select a, ka, 'Visit', pg_temp.at(mon, '11:00'), pg_temp.at(mon, '12:00'), cal, '11111111-1111-1111-1111-111111111111' from fx;
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 12::bigint,
  'an appointment and a busy range of the same time take the same starts, never more');
delete from appointments;
update connections set status = 'invalid' where provider = 'google';
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 15::bigint,
  'a connection Google stopped: busy times no longer count (in-app availability only)');
update connections set status = 'connected', scopes = array['https://www.googleapis.com/auth/calendar.events'] where provider = 'google';
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 15::bigint,
  'a connection without the busy scope: busy times do not count');
delete from connections;
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 15::bigint, 'no Google connection: they do not count');
insert into connections (client_id, provider, status, scopes)
  select a, 'google', 'connected', array['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.events.freebusy'] from fx;
select is((select count(*) from calendar_busy), 0::bigint, 'fix round 1, m4: the disconnect took the saved busy times with it');
select pg_temp.busy(pg_temp.at((select mon from fx), '11:00'), pg_temp.at((select mon from fx), '12:00'));
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 12::bigint, 'connected again with the scope, Google''s busy times count again');
update calendar_busy set user_id = '44444444-4444-4444-4444-444444444444';
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 15::bigint, 'another person''s busy time takes nothing');
delete from calendar_busy;

-- a whole day busy
select pg_temp.busy(pg_temp.at((select mon from fx), '00:00'), pg_temp.at((select mon + 1 from fx), '00:00'));
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 0::bigint, 'a day busy all day has no starts');
select is(pg_temp.reason((select cal from fx), (select mon from fx)), 'Fully booked', 'as superuser (no member) it reads "Fully booked"');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is((select string_agg(reason, '; ') from calendar_slots((select cal from fx), (select mon::timestamp at time zone 'America/Chicago' from fx),
                                                               (select (mon + 1)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago')
           where reason is not null),
  'Busy in Google Calendar', 'a member reads why: "Busy in Google Calendar"');
reset role;
set local role service_role;
select is((select string_agg(reason, '; ') from calendar_slots_service((select cal from fx), (select mon::timestamp at time zone 'America/Chicago' from fx),
                                                                       (select (mon + 1)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago')
           where reason is not null),
  'Fully booked', 'the booking page never names it: "Fully booked"');
reset role;
select is(pg_temp.reason((select cal from fx), (select mon + 1 from fx)), null, 'the next day is untouched');
update calendar_busy set busy = tstzmultirange(tstzrange(pg_temp.at((select mon from fx), '09:00'), pg_temp.at((select mon from fx), '13:00')));
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select a, ka, 'Visit', pg_temp.at(mon, '13:00'), pg_temp.at(mon, '17:00'), cal, '11111111-1111-1111-1111-111111111111' from fx;
set local role authenticated;
select is((select string_agg(reason, '; ') from calendar_slots((select cal from fx), (select mon::timestamp at time zone 'America/Chicago' from fx),
                                                               (select (mon + 1)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago')
           where reason is not null),
  'Fully booked', 'busy in the morning and booked in the afternoon reads "Fully booked"');
reset role;
delete from appointments;
delete from calendar_busy;

-- across a clock change (the dst calendar: Sundays 0 to 6, 60 minutes every 60)
select is((select array_agg(pg_temp.local(s) order by s) filter (where pg_temp.local(s) >= '03:00') from pg_temp.slots((select dst_cal from fx), (select dst from fx)) s),
  array['03:00', '04:00', '05:00']::time[], 'fixture: the clock-change day (spring or autumn) has one 3:00, 4:00 and 5:00 start');
select pg_temp.busy(pg_temp.at((select dst from fx), '04:00'), pg_temp.at((select dst from fx), '06:00'));
select is((select array_agg(pg_temp.local(s) order by s) filter (where pg_temp.local(s) >= '03:00') from pg_temp.slots((select dst_cal from fx), (select dst from fx)) s),
  array['03:00']::time[], 'on the clock-change day, busy 4:00 to 6:00 local takes exactly the 4:00 and 5:00 starts');
delete from calendar_busy;
select pg_temp.busy((select dst::timestamp at time zone 'America/Chicago' from fx), (select (dst + 1)::timestamp at time zone 'America/Chicago' from fx));
select is((select count(*) from pg_temp.slots((select dst_cal from fx), (select dst from fx))), 0::bigint,
  'the whole change day (23 or 25 hours) busy has no starts');
select is(pg_temp.reason((select dst_cal from fx), (select dst from fx)), 'Fully booked', 'and its reason');
delete from calendar_busy;

-- ---------------------------------------------------------------- booking and moving

select pg_temp.busy(pg_temp.at((select mon from fx), '11:00'), pg_temp.at((select mon from fx), '12:00'));
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_book((select cal from fx), pg_temp.at((select mon from fx), '11:00'), (select ka from fx))$$, 'BK023', null,
  'a member booking a time busy in Google is refused (BK023)');
select throws_ok($$select appointment_book((select cal from fx), pg_temp.at((select mon from fx), '11:15'), (select ka from fx), p_anyway => true)$$, 'BK023', null,
  'also between the calendar''s start times, and with Book anyway');
select lives_ok($$select appointment_book((select cal from fx), pg_temp.at((select mon from fx), '14:00'), (select ka from fx))$$, 'a free time books');
select throws_ok($$select appointment_move((select id from appointments), pg_temp.at((select mon from fx), '11:30'))$$, 'BK023', null,
  'fix round 1, m5: a member moving onto a busy time is told it is busy in Google Calendar (BK023)');
select lives_ok($$select appointment_move((select id from appointments), pg_temp.at((select mon from fx), '15:00'))$$, 'moving to a free time works');
reset role;
set local role service_role;
select throws_ok($$select appointment_book((select cal from fx), pg_temp.at((select mon from fx), '11:00'), (select ka from fx), p_booked_via => 'booking_page')$$,
  'BK001', null, 'the booking page gets BK001 SLOT_TAKEN, never the reason');
select throws_ok($$select appointment_move((select id from appointments), pg_temp.at((select mon from fx), '11:30'))$$, 'BK001', null,
  'the service role moving onto it gets BK001, never the reason');
reset role;
update connections set status = 'invalid' where provider = 'google';
set local role authenticated;
select lives_ok($$select appointment_book((select cal from fx), pg_temp.at((select mon from fx), '11:00'), (select ka from fx))$$,
  'with the connection stopped, the busy time books (in-app availability only)');
reset role;
delete from appointments;
update connections set status = 'connected' where provider = 'google';
delete from calendar_busy;

-- ---------------------------------------------------------------- the refresh

set local role service_role;
select is((select array_agg(email || ':' || days order by email) from engine_busy_people((select a from fx))), array['m@a.test:366', 's@a.test:366'],
  'who to ask about: the calendar''s person and whoever has hours of their own, by their address in lower case; the window: a day past the furthest a calendar books...');
reset role;
update calendars set max_days_ahead = case slug when 'cal' then 30 else 20 end;
select is((select max(days) from engine_busy_people((select a from fx))), 31, '...of the calendars that are on (fix round 1, m2)');
select is((select array_agg(email || ':' || days order by email) from engine_busy_people((select a from fx), (select dst_cal from fx))),
  array['m@a.test:31'], 'for one calendar, its people only');
update calendars set max_days_ahead = 365;
update connections set status = 'invalid' where provider = 'google';
select is((select count(*) from engine_busy_people((select a from fx))), 0::bigint, 'nobody while busy times do not count');
update connections set status = 'connected' where provider = 'google';

create function pg_temp.save(p_from timestamptz, p_to timestamptz, p_people jsonb) returns int language sql as $$
  select engine_busy_save((select a from fx), p_from, p_to, p_people)
$$;
create function pg_temp.ranges() returns text language sql as $$
  select string_agg(to_char(lower(r) at time zone 'America/Chicago', 'Dy HH24:MI') || '-' || to_char(upper(r) at time zone 'America/Chicago', 'Dy HH24:MI'), ', ' order by r)
  from calendar_busy b, unnest(b.busy) r where b.user_id = '11111111-1111-1111-1111-111111111111'
$$;
select is(pg_temp.save(pg_temp.at((select mon from fx), '00:00'), pg_temp.at((select mon + 2 from fx), '00:00'),
                       jsonb_build_array(jsonb_build_object('user_id', '11111111-1111-1111-1111-111111111111', 'seen', true, 'busy', jsonb_build_array(
                         jsonb_build_object('s', pg_temp.at((select mon from fx), '10:00'), 'e', pg_temp.at((select mon from fx), '11:00')),
                         jsonb_build_object('s', pg_temp.at((select mon from fx), '10:30'), 'e', pg_temp.at((select mon from fx), '12:00')),
                         jsonb_build_object('s', pg_temp.at((select mon + 1 from fx), '09:00'), 'e', pg_temp.at((select mon + 1 from fx), '10:00')),
                         jsonb_build_object('s', pg_temp.at((select mon + 1 from fx), '23:00'), 'e', pg_temp.at((select mon + 3 from fx), '01:00')),
                         jsonb_build_object('s', pg_temp.at((select mon from fx), '15:00'), 'e', pg_temp.at((select mon from fx), '15:00')))),
                         jsonb_build_object('user_id', '33333333-3333-3333-3333-333333333333', 'seen', true, 'busy', '[]'::jsonb))),
  1, 'saved for the client''s person only (another agency''s person is skipped)');
select is(pg_temp.ranges(), 'Mon 10:00-Mon 12:00, Tue 09:00-Tue 10:00, Tue 23:00-Wed 00:00',
  'overlapping ranges merge, a range past the window is cut at its end, an empty one is dropped');
select is(pg_temp.save(pg_temp.at((select mon from fx), '00:00'), pg_temp.at((select mon + 1 from fx), '00:00'),
                       jsonb_build_array(jsonb_build_object('user_id', '11111111-1111-1111-1111-111111111111', 'seen', true, 'busy', jsonb_build_array(
                         jsonb_build_object('s', pg_temp.at((select mon from fx), '14:00'), 'e', pg_temp.at((select mon from fx), '15:00')))))), 1,
  'a fresh read of one day');
select is(pg_temp.ranges(), 'Mon 14:00-Mon 15:00, Tue 09:00-Tue 10:00, Tue 23:00-Wed 00:00', 'replaces that day''s ranges and keeps the rest');
select pg_temp.save(pg_temp.at((select mon + 1 from fx), '00:00'), pg_temp.at((select mon + 2 from fx), '00:00'),
                    jsonb_build_array(jsonb_build_object('user_id', '11111111-1111-1111-1111-111111111111', 'seen', false)));
select is(pg_temp.ranges(), 'Mon 14:00-Mon 15:00', 'a calendar Google no longer shows keeps nothing inside the window');
select is((select seen from calendar_busy), false, 'and is marked not seen');
update calendar_busy set busy = busy + tstzmultirange(tstzrange(now() - interval '3 days', now() - interval '2 days'));
select pg_temp.save(now(), now() + interval '1 hour', '[]');
select pg_temp.save(now(), now() + interval '1 hour', jsonb_build_array(jsonb_build_object('user_id', '11111111-1111-1111-1111-111111111111', 'seen', true)));
select is(pg_temp.ranges(), 'Mon 14:00-Mon 15:00', 'ranges that ended more than a day ago go');
select throws_ok($$select pg_temp.save(now(), now() + interval '64 days', '[]')$$, '22023', null, 'a window over 63 days is refused');
select throws_ok($$select pg_temp.save(now(), now(), '[]')$$, '22023', null, 'an empty window is refused');

-- ---------------------------------------------------------------- a broken connection: Health and one email a day

update agencies set alert_client_id = (select a from fx) where name = 'agency-1';
insert into messaging_settings (client_id, email_provider) select a, 'gmail' from fx;
select is((select count(*) from engine_busy_alerts_due()), 0::bigint, 'a working connection: no email');
update connections set status = 'invalid' where provider = 'google';
select is((select array_agg(client_id::text || ':' || owners::text) from engine_busy_alerts_due()),
  (select array[a::text || ':{11111111-1111-1111-1111-111111111111}'] from fx), 'stopped: an email to the agency''s owners is due');
select is(engine_busy_alert_sent((select a from fx)), true, 'the first claim today sends it');
select is(engine_busy_alert_sent((select a from fx)), false, 'a second claim the same day does not');
select is((select count(*) from engine_busy_alerts_due()), 0::bigint, 'and it is no longer due today');
select private.health_check();
select is((select words from health_problems where key = 'google_busy:' || (select a from fx) and resolved_at is null),
  'Google busy times for A stopped: its Google connection needs to be connected again.', 'Health opens the problem');
update calendars set active = false;
select private.health_check();
select is((select count(*) from health_problems where key like 'google_busy:%' and resolved_at is null), 0::bigint,
  'a client that takes no bookings has no problem');
update calendars set active = true;
update connections set status = 'connected' where provider = 'google';
select private.health_check();
select is((select count(*) from health_problems where key like 'google_busy:%' and resolved_at is null), 0::bigint, 'connected again, it clears');
-- fix round 1, m1: Google refused the busy permission and the engine took it away (still connected, the scope gone)
update connections set scopes = array['https://www.googleapis.com/auth/calendar.events'] where provider = 'google';
delete from private.busy_alerts;
select private.health_check();
select is((select count(*) from health_problems where key = 'google_busy:' || (select a from fx) and resolved_at is null), 1::bigint,
  'the busy permission taken away after busy times were saved: the problem opens');
select is((select count(*) from engine_busy_alerts_due()), 1::bigint, 'and the email is due');
delete from calendar_busy;
select private.health_check();
select is((select count(*) from health_problems where key like 'google_busy:%' and resolved_at is null), 0::bigint,
  'a connection never given the busy scope (nothing saved) has no problem');

-- ---------------------------------------------------------------- fix round 1, m4: saved busy times never outlive their source

create function pg_temp.kept() returns text language sql as $$
  select coalesce(string_agg(u.email, ', ' order by u.email), '') from calendar_busy b join auth.users u on u.id = b.user_id
$$;
update connections set status = 'connected', scopes = array['https://www.googleapis.com/auth/calendar.events.freebusy'], account_ref = 'm@a.test' where provider = 'google';
insert into calendar_busy (client_id, user_id, seen) select a, u, true from fx, unnest(array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444']::uuid[]) u;
update connections set account_ref = 'm@a.test', status = 'invalid' where provider = 'google';
select is(pg_temp.kept(), 'm@a.test, S@A.test', 'the same Google account (a status change) keeps them');
delete from client_assignments where user_id = '44444444-4444-4444-4444-444444444444';
select is(pg_temp.kept(), 'm@a.test', 'a person taken off the client loses theirs');
insert into calendar_busy (client_id, user_id, seen) select a, '44444444-4444-4444-4444-444444444444', true from fx;
delete from agency_members where user_id = '44444444-4444-4444-4444-444444444444';
select is(pg_temp.kept(), 'm@a.test', 'a person who leaves the agency loses theirs');
update connections set account_ref = 'other@b.test' where provider = 'google';
select is(pg_temp.kept(), '', 'another Google account connected in its place: the client''s go');
insert into calendar_busy (client_id, user_id, seen) select a, '11111111-1111-1111-1111-111111111111', true from fx;
delete from connections where provider = 'google';
select is(pg_temp.kept(), '', 'Google disconnected: they go');
select ok((select bool_and(p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p
           where p.proname in ('google_busy_forget_connection', 'google_busy_forget_person'))
          and not has_function_privilege('authenticated', 'private.google_busy_forget_person()', 'execute'),
  'the clean-up triggers are definers with an empty search_path, nobody''s to call');

-- ---------------------------------------------------------------- fix round 2, R1: a person who left the client is neither asked about nor saved

-- S is back on the agency and the client, on M's calendar, with hours of their own; then taken off the client again
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies where name = 'agency-1';
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into connections (client_id, provider, status, scopes) select a, 'google', 'connected', array['https://www.googleapis.com/auth/calendar.events.freebusy'] from fx;
select is((select array_agg(email order by email) from engine_busy_people((select a from fx))), array['m@a.test', 's@a.test'], 'fixture: both are asked about');
delete from client_assignments where user_id = '44444444-4444-4444-4444-444444444444';
select is((select array_agg(email order by email) from engine_busy_people((select a from fx))), array['m@a.test'],
  'after leaving the client (their hours stay there), they are no longer asked about');
select is(pg_temp.save(now(), now() + interval '1 day', jsonb_build_array(jsonb_build_object('user_id', '44444444-4444-4444-4444-444444444444', 'seen', true))), 0,
  'and an answer for them is not saved');
select is((select count(*) from calendar_busy where user_id = '44444444-4444-4444-4444-444444444444'), 0::bigint, 'nothing of theirs is kept');

-- ---------------------------------------------------------------- fix round 2, R2: the Health problem's edges, and the client's switch

delete from calendar_busy;
delete from private.busy_alerts;
select pg_temp.busy(pg_temp.at((select mon from fx), '11:00'), pg_temp.at((select mon from fx), '12:00'));
-- the busy permission taken away (carry 8b), then the token revoked: invalid without the scope
update connections set scopes = array['https://www.googleapis.com/auth/calendar.events'] where provider = 'google';
select private.health_check();
update connections set status = 'invalid' where provider = 'google';
select private.health_check();
select is((select count(*) from health_problems where key = 'google_busy:' || (select a from fx) and resolved_at is null), 1::bigint,
  'the permission taken away, then the token revoked: the problem stays open');
-- the switch off: nothing raised, emailed, read or counted
update connections set status = 'connected', scopes = array['https://www.googleapis.com/auth/calendar.events.freebusy'] where provider = 'google';
set local role service_role;
select is(engine_busy_switch_off((select a from fx)), true, 'the callback turns the client''s switch off');
select is(engine_busy_switch_off((select a from fx)), false, 'once');
reset role;
select is((select calendar_google_busy from clients where id = (select a from fx)), false, 'the switch is off');
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 15::bigint, 'off: busy times do not count');
select is((select count(*) from engine_busy_people((select a from fx))), 0::bigint, 'off: nobody is asked about');
update connections set status = 'invalid' where provider = 'google';
select private.health_check();
select is((select count(*) from health_problems where key like 'google_busy:%' and resolved_at is null), 0::bigint, 'off: a stopped connection raises no problem');
select is((select count(*) from engine_busy_alerts_due()), 0::bigint, 'off: and no email');
-- an owner turns it on again (clients' update policy)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$update clients set calendar_google_busy = true where id = (select a from fx)$$, 'an owner turns it on');
reset role;
select is((select calendar_google_busy from clients where id = (select a from fx)), true, 'it is on');
select private.health_check();
select is((select count(*) from health_problems where key = 'google_busy:' || (select a from fx) and resolved_at is null), 1::bigint, 'on again: the stopped connection is a problem again');
select ok(not has_function_privilege('authenticated', 'public.engine_busy_switch_off(bigint)', 'execute'), 'members cannot call the switch-off');

select * from finish();
rollback;
