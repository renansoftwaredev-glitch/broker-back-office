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

-- The slot engine (Task R5a-1): private.calendar_slots_for and its two entries. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S, T = staff of agency 1, assigned to A   O = owner of agency 2
-- Client A (agency 1, America/Chicago) and C (agency 2), back-dated one day (EF10); a contact on A.
-- Schedules on A: sm (M, Chicago, Mon to Fri 9 to 5), sd (M, Chicago, Sundays 0 to 6 and 9 to 5), ss (S, Chicago, Mon to Fri 9 to 5),
-- sp (T, Phoenix, every day 9 to 5).
-- Calendars on A: cal (personal, M on sm, 60 min every 30), dst (personal, M on sd, 60 every 60), phx (personal, T on sp, 60 every 60),
-- rr (round robin, M on sm and S on ss, 60 every 60), menu (service menu, S on ss, 30 every 30; svc90 is a 90-minute service).
-- Dates come from today, so the file holds on any day: mon is the Monday 7 to 13 days ahead; dst is the next day in America/Chicago that
-- is not 24 hours long (a Sunday in March or November).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('33333333-3333-3333-3333-333333333333');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
    ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.id::uuid from clients c, (values ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555')) u (id)
  where c.name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, 'Pat' from clients;
set local engine.bulk = off;

insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select c.id, v.u::uuid, v.n, v.tz from clients c,
    (values ('11111111-1111-1111-1111-111111111111', 'sm', 'America/Chicago'), ('11111111-1111-1111-1111-111111111111', 'sd', 'America/Chicago'),
            ('44444444-4444-4444-4444-444444444444', 'ss', 'America/Chicago'), ('55555555-5555-5555-5555-555555555555', 'sp', 'America/Phoenix')) v (u, n, tz)
  where c.name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d where s.name in ('sm', 'ss')
  union all select s.client_id, s.id, 0, '00:00', '06:00' from availability_schedules s where s.name = 'sd'
  union all select s.client_id, s.id, 0, '09:00', '17:00' from availability_schedules s where s.name = 'sd'
  union all select s.client_id, s.id, d, '09:00', '17:00' from availability_schedules s, generate_series(0, 6) d where s.name = 'sp';
insert into services (client_id, name, duration_min) select id, 'Long visit', 90 from clients where name = 'A';
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select c.id, v.n, v.n, v.t, v.u::uuid, v.d, v.i, 0, 365 from clients c,
    (values ('cal', 'personal', '11111111-1111-1111-1111-111111111111', 60, 30), ('dst', 'personal', '11111111-1111-1111-1111-111111111111', 60, 60),
            ('phx', 'personal', '55555555-5555-5555-5555-555555555555', 60, 60), ('rr', 'round_robin', null, 60, 60),
            ('menu', 'service_menu', null, 30, 30)) v (n, t, u, d, i)
  where c.name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id
  from calendars k join availability_schedules s on s.client_id = k.client_id
  where (k.slug, s.name) in (('cal', 'sm'), ('dst', 'sd'), ('phx', 'sp'), ('rr', 'sm'), ('rr', 'ss'), ('menu', 'ss'));

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from contacts where client_id = (select id from clients where name = 'A')) as ka,
       (select id from calendars where slug = 'cal') as cal, (select id from calendars where slug = 'dst') as dst_cal,
       (select id from calendars where slug = 'phx') as phx, (select id from calendars where slug = 'rr') as rr,
       (select id from calendars where slug = 'menu') as menu, (select id from services) as svc90,
       (select id from availability_schedules where name = 'sm') as sm,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon,
       (select min(d::date) from generate_series(current_date + 1, current_date + 366, interval '1 day') d
        where ((d::date + 1)::timestamp at time zone 'America/Chicago') - (d::date::timestamp at time zone 'America/Chicago') <> interval '24 hours') as dst;
grant select on fx to authenticated, service_role;

-- A day's free starts (local day d of zone tz), and its reason
create function pg_temp.slots(p_cal bigint, p_day date, p_tz text default 'America/Chicago', p_member uuid default null, p_service bigint default null)
returns setof timestamptz language sql as $$
  select f.starts_at from private.calendar_slots_for(p_cal, p_day::timestamp at time zone p_tz, (p_day + 1)::timestamp at time zone p_tz, p_tz, p_member, p_service) f
  where f.starts_at is not null
$$;
create function pg_temp.reason(p_cal bigint, p_day date, p_tz text default 'America/Chicago') returns text language sql as $$
  select string_agg(f.reason, '; ') from private.calendar_slots_for(p_cal, p_day::timestamp at time zone p_tz, (p_day + 1)::timestamp at time zone p_tz, p_tz) f
  where f.reason is not null
$$;
create function pg_temp.local(p_at timestamptz, p_tz text default 'America/Chicago') returns time language sql as $$ select (p_at at time zone p_tz)::time $$;
create function pg_temp.book(p_cal bigint, p_user uuid, p_day date, p_from time, p_to time, p_status text default 'booked') returns void language sql as $$
  insert into appointments (client_id, contact_id, title, starts_at, ends_at, status, calendar_id, assigned_user_id)
  select fx.a, fx.ka, 'Visit', (p_day + p_from) at time zone 'America/Chicago', (p_day + p_to) at time zone 'America/Chicago', p_status, p_cal, p_user from fx
$$;

-- ---------------------------------------------------------------- hours and steps

select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 15::bigint, 'Monday 9 to 5: 60 minutes every 30 is 15 starts');
select is((select array[min(pg_temp.local(s)), max(pg_temp.local(s))] from pg_temp.slots((select cal from fx), (select mon from fx)) s),
  array['09:00'::time, '16:00'::time], 'the first start is the window''s start, the last one ends at closing');
select is(pg_temp.reason((select cal from fx), (select mon from fx)), null, 'a day with times has no reason');
select is(pg_temp.reason((select cal from fx), (select mon + 5 from fx)), 'Off this day', 'a Saturday without hours is "Off this day"');
select is((select count(*) from private.calendar_slots_for((select cal from fx), (select mon::timestamp at time zone 'America/Chicago' from fx),
                                                          (select (mon + 7)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago') where reason is not null),
  2::bigint, 'a week: one reason row for each day without times (the weekend)');
select throws_ok($$select * from private.calendar_slots_for((select cal from fx), now(), now() + interval '62 days 1 hour 1 second', 'UTC')$$,
  'BK004', null, 'more than 62 days (and an autumn change''s hour) is refused');
select lives_ok($$select * from private.calendar_slots_for((select cal from fx), (select (dst - 10)::timestamp at time zone 'America/Chicago' from fx),
                                                           (select (dst + 52)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago')$$,
  'review n1: 62 local days across a clock change are fine (62 days and an hour in autumn)');
select lives_ok($$select * from private.calendar_slots_for((select cal from fx), now(), now() + interval '62 days', 'UTC')$$, '62 days is fine');
select throws_ok($$select * from private.calendar_slots_for((select cal from fx), now(), now() + interval '1 day', 'Mars/Base')$$,
  '22023', null, 'an unknown time zone is refused');

-- ---------------------------------------------------------------- conflicts and buffers

select pg_temp.book((select cal from fx), '11111111-1111-1111-1111-111111111111', (select mon from fx), '11:00', '12:00');
update appointments set calendar_id = null where title = 'Visit'; -- an appointment of M's on no calendar still blocks M
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 12::bigint,
  'an appointment of the member (any calendar) takes the starts that overlap it: 10:30, 11:00, 11:30');
select ok((select array['10:00'::time, '12:00'::time] <@ array_agg(pg_temp.local(s)) from pg_temp.slots((select cal from fx), (select mon from fx)) s),
  'a start that ends as it begins, and one that starts as it ends, are free');
select pg_temp.book((select cal from fx), '11111111-1111-1111-1111-111111111111', (select mon from fx), '14:00', '15:00', 'cancelled');
select pg_temp.book((select rr from fx), '44444444-4444-4444-4444-444444444444', (select mon from fx), '09:00', '10:00');
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 12::bigint,
  'a cancelled appointment and another person''s appointment take nothing');
update calendars set buffer_before_min = 30, buffer_after_min = 30 where slug = 'cal';
select is((select array_agg(pg_temp.local(s) order by s) from pg_temp.slots((select cal from fx), (select mon from fx)) s),
  array['13:00', '13:30', '14:00', '14:30', '15:00', '15:30']::time[],
  'buffers: a start fits with 30 minutes before and after inside the hours, and away from the appointment widened by both');
update calendars set buffer_before_min = 0, buffer_after_min = 0, slot_interval_min = 45 where slug = 'cal';
select is((select array_agg(pg_temp.local(s) order by s) from pg_temp.slots((select cal from fx), (select mon from fx)) s),
  array['09:00', '09:45', '12:00', '12:45', '13:30', '14:15', '15:00', '15:45']::time[], 'starts step by the interval from the window''s start');
update calendars set slot_interval_min = 30 where slug = 'cal';

-- ---------------------------------------------------------------- overrides and closed days

insert into availability_overrides (client_id, schedule_id, starts_on, ends_on, closed)
  select a, sm, mon + 7, mon + 7, true from fx;
select is(pg_temp.reason((select cal from fx), (select mon + 7 from fx)), 'Off this day', 'a day the override closes is "Off this day"');
insert into availability_overrides (client_id, schedule_id, starts_on, ends_on, closed, opens, closes)
  select a, sm, mon + 8, mon + 8, false, '10:00', '12:00' from fx;
select is((select array_agg(pg_temp.local(s) order by s) from pg_temp.slots((select cal from fx), (select mon + 8 from fx)) s),
  array['10:00', '10:30', '11:00']::time[], 'custom hours replace the weekly hours on that date');
insert into availability_overrides (client_id, schedule_id, starts_on, ends_on, every_2_weeks, closed)
  select a, sm, mon + 14, mon + 56, true, true from fx;
select is(array[pg_temp.reason((select cal from fx), (select mon + 14 from fx)), pg_temp.reason((select cal from fx), (select mon + 21 from fx)),
                pg_temp.reason((select cal from fx), (select mon + 28 from fx)), pg_temp.reason((select cal from fx), (select mon + 63 from fx))],
  array['Off this day', null, 'Off this day', null], 'every 2 weeks from the anchor, until the range ends');
insert into availability_overrides (client_id, schedule_id, starts_on, ends_on, weekday, closed, opens, closes)
  select a, sm, mon + 29, mon + 43, 3, false, '12:00', '14:00' from fx;
select is(array[(select count(*) from pg_temp.slots((select cal from fx), (select mon + 29 from fx))),
                (select count(*) from pg_temp.slots((select cal from fx), (select mon + 30 from fx))),
                (select count(*) from pg_temp.slots((select cal from fx), (select mon + 37 from fx)))],
  array[15, 3, 3]::bigint[], 'a season range on one weekday: its Wednesdays have the custom hours, its Tuesdays keep the week');
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Holiday', mon + 1, mon + 1 from fx;
select is(pg_temp.reason((select cal from fx), (select mon + 1 from fx)), 'Closed', 'a client closed day is "Closed" on every calendar');
select is((select count(*) from pg_temp.slots((select rr from fx), (select mon + 1 from fx))), 0::bigint, 'and has no times on any calendar');

-- ---------------------------------------------------------------- limits

update calendars set min_notice_min = 43200 where slug = 'cal';
select is(pg_temp.reason((select cal from fx), (select mon from fx)), 'Too soon to book', 'every start before the notice: "Too soon to book"');
update calendars set min_notice_min = 0, max_days_ahead = 1 where slug = 'cal';
select is(pg_temp.reason((select cal from fx), (select mon from fx)), 'Past the booking window', 'a day after the window: "Past the booking window"');
update calendars set max_days_ahead = 365, daily_cap = 1 where slug = 'cal';
select pg_temp.book((select cal from fx), '11111111-1111-1111-1111-111111111111', (select mon + 2 from fx), '09:00', '10:00');
select is(pg_temp.reason((select cal from fx), (select mon + 2 from fx)), 'Fully booked', 'the calendar''s daily cap reached: "Fully booked"');
update calendars set daily_cap = null where slug = 'cal';
update calendar_members set daily_max = 1 where calendar_id = (select cal from fx);
select is(pg_temp.reason((select cal from fx), (select mon + 2 from fx)), 'Fully booked', 'the member''s daily max reached: "Fully booked"');
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon from fx))), 12::bigint,
  'the daily max counts the appointments on this calendar only (Monday''s is on none)');
update calendar_members set daily_max = null where calendar_id = (select cal from fx);
select is((select count(*) from pg_temp.slots((select cal from fx), (select mon + 2 from fx))), 13::bigint, 'without a cap the day has its other times');

-- review m3: the starts counted for a day's reason are the whole asked day's
select is((select string_agg(reason, '; ') from private.calendar_slots_for((select cal from fx), (select (mon + time '18:00') at time zone 'America/Chicago' from fx),
             (select (mon + 1)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago') where reason is not null),
  'Too soon to book', 'a work day asked from after its hours: "Too soon to book", not "Off this day"');
select is((select count(*) from private.calendar_slots_for((select cal from fx), (select (mon + time '12:00') at time zone 'America/Chicago' from fx),
             (select (mon + 1)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago') where starts_at is not null),
  9::bigint, 'asked from noon: only the starts from noon (12:00 to 16:00), and no reason');
select is((select string_agg(reason, '; ') from private.calendar_slots_for((select cal from fx),
             ((now() at time zone 'America/Chicago')::date - 1)::timestamp at time zone 'America/Chicago',
             (now() at time zone 'America/Chicago')::date::timestamp at time zone 'America/Chicago', 'America/Chicago') where reason is not null),
  'Past', 'a day that is over: "Past"');

-- ---------------------------------------------------------------- time zones

select is((select count(*) from pg_temp.slots((select dst_cal from fx), (select dst from fx)) s where pg_temp.local(s) >= '09:00'), 8::bigint,
  'the day the clocks change (America/Chicago): 9 to 5 still has 8 one-hour starts');
select is((select min(pg_temp.local(s)) from pg_temp.slots((select dst_cal from fx), (select dst from fx)) s where pg_temp.local(s) >= '09:00'),
  '09:00'::time, 'and they start at 9:00 local time, in the offset after the change');
select is((select count(*) from pg_temp.slots((select dst_cal from fx), (select dst from fx)) s where pg_temp.local(s) < '09:00'),
  (select (extract(epoch from (((dst + time '06:00') at time zone 'America/Chicago') - (dst::timestamp at time zone 'America/Chicago'))) / 3600)::bigint from fx),
  'a window across the change has one start for each real hour in it (5 in spring, 7 in autumn)');
create temp table autumn as
select (dst + 1)::timestamp at time zone 'America/Chicago' - dst::timestamp at time zone 'America/Chicago' > interval '24 hours' as yes from fx;
select is((select count(distinct pg_temp.local(s)) from pg_temp.slots((select dst_cal from fx), (select dst from fx)) s where pg_temp.local(s) < '09:00'),
  (select case when yes then 6 else 5 end from autumn)::bigint, 'local starts 0 to 5 AM: in spring without 2 AM (5), in autumn 1 AM twice (6 distinct)');
select is((select bool_or(pg_temp.local(s) >= '02:00' and pg_temp.local(s) < '03:00') from pg_temp.slots((select dst_cal from fx), (select dst from fx)) s),
  (select yes from autumn), 'no start at a local time that does not exist (2 AM in spring)');
select is((select min(s) from pg_temp.slots((select phx from fx), (select dst from fx), 'America/Phoenix') s),
  (select (dst + time '16:00') at time zone 'UTC' from fx),
  'America/Phoenix (no daylight saving) is not moved by Chicago''s change: the first start is exactly 9:00 there, 16:00 UTC');
select ok((select min(s) from pg_temp.slots((select phx from fx), (select mon from fx), 'America/Phoenix') s) = (select (mon + time '16:00') at time zone 'UTC' from fx)
          and (select min(s) from pg_temp.slots((select phx from fx), (select mon from fx), 'America/Phoenix') s)
              <> (select min(s) from pg_temp.slots((select cal from fx), (select mon from fx)) s),
  'the weekly hours are read in the schedule''s zone: Phoenix''s 9:00 is 16:00 UTC, not a Chicago member''s 9:00');
select is((select count(*) from pg_temp.slots((select phx from fx), (select dst from fx), 'America/Phoenix')), 8::bigint, 'and has its 8 starts that day');
select is((select array_agg(s order by s) from pg_temp.slots((select cal from fx), (select mon + 3 from fx)) s),
  (select array_agg(f.starts_at order by f.starts_at) from private.calendar_slots_for((select cal from fx),
     (select (mon + 3)::timestamp at time zone 'America/Chicago' from fx), (select (mon + 4)::timestamp at time zone 'America/Chicago' from fx), 'Asia/Tokyo') f
   where f.starts_at is not null),
  'the asked zone changes nothing about the times (they are UTC)');
select is((select array_agg(distinct f.day) from private.calendar_slots_for((select cal from fx),
     (select (mon + 3)::timestamp at time zone 'America/Chicago' from fx), (select (mon + 4)::timestamp at time zone 'America/Chicago' from fx), 'Asia/Tokyo') f
   where f.starts_at is not null),
  (select array[mon + 4] from fx), 'only the days they fall on: Thursday 9 AM to 4 PM in Chicago is Friday morning in Tokyo');

-- ---------------------------------------------------------------- members and services

select is((select count(*) from private.calendar_slots_for((select rr from fx), (select mon::timestamp at time zone 'America/Chicago' from fx),
                                                          (select (mon + 1)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago') where starts_at is not null),
  14::bigint, 'round robin: the members'' union, one row each (M 7 around 11:00, S 7 around 9:00)');
select is((select array_agg(distinct f.member) from private.calendar_slots_for((select rr from fx), (select mon::timestamp at time zone 'America/Chicago' from fx),
            (select (mon + 1)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago', '44444444-4444-4444-4444-444444444444') f where f.starts_at is not null),
  array['44444444-4444-4444-4444-444444444444'::uuid], 'p_member: that member''s times only');
select is(array[(select count(*) from pg_temp.slots((select menu from fx), (select mon from fx))),
                (select count(*) from pg_temp.slots((select menu from fx), (select mon from fx), 'America/Chicago', null, (select svc90 from fx)))],
  array[14, 12]::bigint[], 'a service menu: the calendar''s 30 minutes by default, the service''s 90 when one is asked');
select throws_ok($$select * from pg_temp.slots((select cal from fx), (select mon from fx), 'America/Chicago', null, (select svc90 from fx))$$,
  'BK008', null, 'a calendar with no such service refuses it');
update services set active = false;
select throws_ok($$select * from pg_temp.slots((select menu from fx), (select mon from fx), 'America/Chicago', null, (select svc90 from fx))$$,
  'BK008', null, 'a service that is off is not offered');
update services set active = true;

-- ---------------------------------------------------------------- review n4: which day each limit counts on

-- a date with a closed override and a custom-hours override: closed wins
insert into availability_overrides (client_id, schedule_id, starts_on, ends_on, closed, opens, closes) select a, sm, mon + 9, mon + 9, false, '10:00', '12:00' from fx;
insert into availability_overrides (client_id, schedule_id, starts_on, ends_on, closed) select a, sm, mon + 9, mon + 9, true from fx;
select is(pg_temp.reason((select cal from fx), (select mon + 9 from fx)), 'Off this day', 'a closed override beats custom hours on the same date');
-- the calendar's cap counts the client's days: a 7 PM visit in Chicago is the next day in UTC, and still fills that Chicago day (S's visit,
-- so M's own daily max, which defaults to the cap, counts nothing)
update calendars set daily_cap = 1 where slug = 'cal';
select pg_temp.book((select cal from fx), '44444444-4444-4444-4444-444444444444', (select mon + 4 from fx), '19:00', '20:00');
select is(pg_temp.reason((select cal from fx), (select mon + 4 from fx)), 'Fully booked', 'the calendar''s cap counts days in the client''s zone, not UTC');
update calendars set daily_cap = null where slug = 'cal';
-- the member's max counts the schedule's days: an 11 PM visit in Phoenix is the next day in Chicago, and still fills that Phoenix day
update calendar_members set daily_max = 1 where calendar_id = (select phx from fx);
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select a, ka, 'Late', (mon + 5 + time '23:00') at time zone 'America/Phoenix', (mon + 5 + time '23:30') at time zone 'America/Phoenix', phx,
         '55555555-5555-5555-5555-555555555555' from fx;
select is(array[pg_temp.reason((select phx from fx), (select mon + 5 from fx), 'America/Phoenix'),
                (select count(*) from pg_temp.slots((select phx from fx), (select mon + 6 from fx), 'America/Phoenix'))::text],
  array['Fully booked', '8'], 'the member''s max counts days in the schedule''s zone (Phoenix), not the client''s (Chicago)');
update calendar_members set daily_max = null where calendar_id = (select phx from fx);

-- ---------------------------------------------------------------- the entries

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from calendar_slots((select cal from fx), (select mon::timestamp at time zone 'America/Chicago' from fx),
                                               (select (mon + 1)::timestamp at time zone 'America/Chicago' from fx), 'America/Chicago') where starts_at is not null),
  12::bigint, 'a member who reaches the client reads the times through calendar_slots');
select throws_ok($$select * from public.calendar_slots_service((select cal from fx), now(), now() + interval '1 day', 'UTC')$$,
  '42501', null, 'the service-role entry is not the members''');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select throws_ok($$select * from calendar_slots((select cal from fx), now(), now() + interval '1 day', 'UTC')$$,
  'BK002', null, 'another agency''s member: not found');
select throws_ok($$select * from private.calendar_slots_for((select cal from fx), now(), now() + interval '1 day', 'UTC')$$,
  '42501', null, 'members never reach the private function itself');
reset role;
update calendars set active = false where slug = 'cal';
set local role service_role;
select throws_ok($$select * from public.calendar_slots_service((select cal from fx), now(), now() + interval '1 day', 'UTC')$$,
  'BK002', null, 'a calendar that is off shows no times');
reset role;

select * from finish();
rollback;
