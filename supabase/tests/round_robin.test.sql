begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(104);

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

-- Task R5c-1: round robin, groups and C193. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1 ("Mia Owner")   S, T = staff of agency 1 assigned to A ("Sam Staff", "Tia Third")   D = admin of agency 1
-- O = owner of agency 2
-- Client A (agency 1, America/Chicago, link part "a") and C (agency 2, "c"), back-dated one day; a contact on A; A's Google connection
-- (connected, with the calendar and busy scopes). Each of M, S, T, D has a schedule of their own: Monday to Friday 9 to 12, Chicago.
-- Calendars on A (60 minutes every 60, notice 0, 365 days ahead):
--   rr (round robin, availability mode): M (priority 1), S (priority 1), T (priority 2, daily max 1), added in that order;
--   eq (round robin, equal mode): M (priority 1), S (priority 5);
--   pers (personal, S), off (personal, S, turned off), dee (round robin, D), menu (service menu, S), nobody (round robin, nobody on it).
-- Fix round 1: client B (agency 1) too, and Sam is assigned to A and B; Sam's visits on Friday (pers at 10, no calendar at 11).
-- mon is the Monday 7 to 13 days ahead; tue, wed the days after; sat the Saturday before mon.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'm@a.test', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 's@a.test', '{"full_name": "Sam Staff"}'),
  ('55555555-5555-5555-5555-555555555555', 't@a.test', '{"full_name": "Tia Third"}'),
  ('66666666-6666-6666-6666-666666666666', 'd@a.test', '{"full_name": "Dee Admin"}'),
  ('33333333-3333-3333-3333-333333333333', 'o@c.test', '{}');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'admin'),
    ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u::uuid from clients c, unnest(array['44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555555']) u
  where c.name = 'A';
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'B';
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone) select id, 'Kim', '+13125550101' from clients where name = 'A';
set local engine.bulk = off;
insert into connections (client_id, provider, status, scopes)
  select id, 'google', 'connected', array['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.events.freebusy']
  from clients where name = 'A';
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select c.id, u::uuid, 'hours', 'America/Chicago' from clients c,
    unnest(array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555555',
                 '66666666-6666-6666-6666-666666666666']) u
  where c.name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '12:00'::time from availability_schedules s, generate_series(1, 5) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, active)
  select c.id, v.n, v.n, v.t, v.u::uuid, 60, 60, 0, 365, v.act from clients c,
    (values ('rr', 'round_robin', null, true), ('eq', 'round_robin', null, true), ('pers', 'personal', '44444444-4444-4444-4444-444444444444', true),
            ('off', 'personal', '44444444-4444-4444-4444-444444444444', false), ('dee', 'round_robin', null, true), ('menu', 'service_menu', null, true),
            ('nobody', 'round_robin', null, true)) v (n, t, u, act)
  where c.name = 'A';
-- the schedule of p_user on A; one member a statement, so the order they were added is their ids'
create function pg_temp.hours(p_user uuid) returns bigint language sql as $$
  select s.id from availability_schedules s where s.owner_user_id = p_user
$$;
create function pg_temp.cal(p_slug text) returns bigint language sql as $$ select id from calendars where slug = p_slug $$;
insert into calendar_members (client_id, calendar_id, user_id, schedule_id, priority)
  select client_id, id, '11111111-1111-1111-1111-111111111111', pg_temp.hours('11111111-1111-1111-1111-111111111111'), 1 from calendars where slug in ('rr', 'eq');
insert into calendar_members (client_id, calendar_id, user_id, schedule_id, priority)
  select client_id, id, '44444444-4444-4444-4444-444444444444', pg_temp.hours('44444444-4444-4444-4444-444444444444'), case when slug = 'eq' then 5 else 1 end
  from calendars where slug in ('rr', 'eq', 'pers', 'off', 'menu');
insert into calendar_members (client_id, calendar_id, user_id, schedule_id, priority, daily_max)
  select client_id, id, '55555555-5555-5555-5555-555555555555', pg_temp.hours('55555555-5555-5555-5555-555555555555'), 2, 1 from calendars where slug = 'rr';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select client_id, id, '66666666-6666-6666-6666-666666666666', pg_temp.hours('66666666-6666-6666-6666-666666666666') from calendars where slug = 'dee';
update calendars set rr_mode = 'equal' where slug = 'eq';
insert into calendars (client_id, name, slug, type) select id, 'Theirs', 'theirs', 'round_robin' from clients where name = 'C';
insert into calendars (client_id, name, slug, type, rr_mode) select id, 'Fresh', 'fresh', 'round_robin', 'equal' from clients where name = 'A';

-- Sam's Friday: a visit on his personal calendar at 10 and one on no calendar at 11 (section 11 reassigns them once he has left)
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select k.client_id, (select id from contacts), v.t, ((current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 + 4) + v.h) at time zone 'America/Chicago',
         ((current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 + 4) + v.h + interval '1 hour') at time zone 'America/Chicago',
         case when v.t = 'Friday on pers' then k.id end, '44444444-4444-4444-4444-444444444444'
  from calendars k, (values ('Friday on pers', time '10:00'), ('Friday, no calendar', time '11:00')) v (t, h) where k.slug = 'pers';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from contacts) as ka,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon,
       (select id from calendars where slug = 'theirs') as theirs,
       null::bigint as b1, null::bigint as b2, null::bigint as g;
grant select, update on fx to authenticated, service_role;
create function pg_temp.at(p_day date, p_time time) returns timestamptz language sql as $$ select (p_day + p_time) at time zone 'America/Chicago' $$;
create function pg_temp.day(p_plus int) returns date language sql as $$ select mon + p_plus from fx $$;
-- who a calendar's start went to, by first name
create function pg_temp.who(p_id bigint) returns text language sql as $$
  select split_part(u.raw_user_meta_data ->> 'full_name', ' ', 1) from appointments a join auth.users u on u.id = a.assigned_user_id where a.id = p_id
$$;
-- the owner's booking of p_slug at p_day p_time, by the first name of who got it (a refusal raises its code)
create function pg_temp.book(p_slug text, p_day date, p_time time) returns text language plpgsql as $$
declare
  v bigint;
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}', true);
  set local role authenticated;
  v := appointment_book(pg_temp.cal(p_slug), pg_temp.at(p_day, p_time), p_contact => (select ka from fx));
  reset role;
  return pg_temp.who(v);
end;
$$;
-- the booking page's booking (the service role): who got it
create function pg_temp.page_book(p_slug text, p_day date, p_time time) returns text language plpgsql as $$
declare
  v bigint;
begin
  set local role service_role;
  v := appointment_book(pg_temp.cal(p_slug), pg_temp.at(p_day, p_time), p_contact => (select ka from fx), p_booked_via => 'booking_page');
  reset role;
  return pg_temp.who(v);
end;
$$;
create function pg_temp.order_of(p_slug text) returns text language sql as $$
  select string_agg(split_part(u.raw_user_meta_data ->> 'full_name', ' ', 1), ', ' order by o.n)
  from unnest(private.round_robin_order((select k from calendars k where k.slug = p_slug))) with ordinality o (id, n) join auth.users u on u.id = o.id
$$;
create function pg_temp.starts(p_slug text, p_day date) returns bigint language sql as $$
  select count(distinct f.starts_at) from private.calendar_slots_for(pg_temp.cal(p_slug), p_day::timestamp at time zone 'America/Chicago',
                                                                     (p_day + 1)::timestamp at time zone 'America/Chicago', 'America/Chicago') f
  where f.starts_at is not null
$$;

-- ---------------------------------------------------------------- 1. the free times: the members' union

-- M is busy in Google on Monday from 11 to 12
insert into calendar_busy (client_id, user_id, busy, seen)
  select a, '11111111-1111-1111-1111-111111111111', tstzmultirange(tstzrange(pg_temp.at(mon, '11:00'), pg_temp.at(mon, '12:00'))), true from fx;
select is(pg_temp.starts('rr', (select mon from fx)), 3::bigint, 'round robin: a start is free when any member is (9, 10 and 11 on Monday)');
select is((select string_agg(split_part(u.raw_user_meta_data ->> 'full_name', ' ', 1), ', ' order by u.email)
           from private.calendar_slots_for(pg_temp.cal('rr'), pg_temp.at((select mon from fx), '11:00'), pg_temp.at((select mon from fx), '11:01'), 'America/Chicago') f
           join auth.users u on u.id = f.member),
  'Sam, Tia', 'at 11 Mia is busy in Google: the start is offered with Sam and Tia');
select is((select string_agg(f.reason, '; ') from private.calendar_slots_for(pg_temp.cal('rr'), (pg_temp.day(-2))::timestamp at time zone 'America/Chicago',
                                                                              (pg_temp.day(-1))::timestamp at time zone 'America/Chicago', 'America/Chicago') f),
  'Off this day', 'a Saturday with nobody''s hours says why');

-- ---------------------------------------------------------------- 2. who gets it: availability mode (priority, then 30 days, then added)

select is(pg_temp.order_of('rr'), 'Mia, Sam, Tia', 'by priority; Mia and Sam tie, and Mia was added first');
-- an old visit of Mia's (40 days ago) does not count; one 5 days ago does
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status, calendar_id, assigned_user_id, created_at)
  select a, ka, 'old', now() - interval '39 days', now() - interval '39 days' + interval '1 hour', 'completed', pg_temp.cal('rr'),
         '11111111-1111-1111-1111-111111111111', now() - interval '40 days' from fx;
select is(pg_temp.order_of('rr'), 'Mia, Sam, Tia', 'a booking older than 30 days does not break the tie');
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status, calendar_id, assigned_user_id, created_at)
  select a, ka, 'recent', now() - interval '4 days', now() - interval '4 days' + interval '1 hour', 'completed', pg_temp.cal('rr'),
         '11111111-1111-1111-1111-111111111111', now() - interval '5 days' from fx;
select is(pg_temp.order_of('rr'), 'Sam, Mia, Tia', 'a tie goes to the one with fewer bookings on this calendar in the last 30 days');

select is(pg_temp.book('rr', (select mon from fx), '09:00'), 'Sam', 'Monday 9:00 goes to Sam (first in line)');
reset role;
select is(pg_temp.book('rr', (select mon from fx), '09:00'), 'Mia', 'the same start again goes to the next free person: Mia');
reset role;
select is(pg_temp.book('rr', (select mon from fx), '09:00'), 'Tia', 'then to Tia, a lower priority, as the others are taken');
reset role;
select throws_ok($$select pg_temp.book('rr', (select mon from fx), '09:00')$$, 'BK001', 'SLOT_TAKEN', 'nobody free at 9:00: That time was just taken');
reset role;
select is(pg_temp.book('rr', (select mon from fx), '10:00'), 'Sam', '10:00 to Sam: Mia has more bookings in the last 30 days');
reset role;
select is(pg_temp.book('rr', (select mon from fx), '10:00'), 'Mia', 'then Mia');

-- ---------------------------------------------------------------- 3. daily_max and Google busy

reset role;
select throws_ok($$select pg_temp.page_book('rr', (select mon from fx), '10:00')$$, 'BK001', 'SLOT_TAKEN',
  'Tia is free at 10:00 but at her daily max of 1: the booking page never books her over it');
select throws_ok($$select pg_temp.book('rr', (select mon from fx), '10:00')$$, 'BK018', null,
  'a member is told why and may Book anyway (EN373), as on any calendar');
reset role;
select is(pg_temp.book('rr', (select mon from fx), '11:00'), 'Sam', '11:00 to Sam');
reset role;
select throws_ok($$select pg_temp.page_book('rr', (select mon from fx), '11:00')$$, 'BK001', 'SLOT_TAKEN',
  '11:00 again: Mia is busy in Google and Tia at her max, so nobody takes it');
reset role;
select is(pg_temp.starts('rr', (select mon from fx)), 0::bigint, 'Monday has no free start left');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is((select string_agg(f.reason, '; ') from calendar_slots(pg_temp.cal('rr'), (select mon from fx)::timestamp at time zone 'America/Chicago',
                                                                    ((select mon from fx) + 1)::timestamp at time zone 'America/Chicago', 'America/Chicago') f),
  'Fully booked', 'and says why in words');
reset role;

-- ---------------------------------------------------------------- 4. equal mode

-- Mia: a visit and a booking the team cancelled (both count); Sam: one the customer cancelled (does not)
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status, calendar_id, assigned_user_id, cancelled_by_staff, created_at)
  select a, ka, v.t, now() - interval '49 days', now() - interval '49 days' + interval '1 hour', v.s, pg_temp.cal('eq'), v.u::uuid, v.staff, now() - interval '50 days'
  from fx, (values ('visit', 'completed', '11111111-1111-1111-1111-111111111111', false), ('team cancel', 'cancelled', '11111111-1111-1111-1111-111111111111', true),
                   ('customer cancel', 'cancelled', '44444444-4444-4444-4444-444444444444', false)) v (t, s, u, staff);
select is(pg_temp.order_of('eq'), 'Sam, Mia', 'equal: the lowest count first, whatever the priority; a customer''s cancel does not count, the team''s does');
select is(pg_temp.book('eq', pg_temp.day(1), '09:00'), 'Sam', 'Tuesday 9:00 to Sam (0 against 2)');
reset role;
select is(pg_temp.book('eq', pg_temp.day(1), '10:00'), 'Sam', '10:00 to Sam (1 against 2)');
reset role;
select is(pg_temp.book('eq', pg_temp.day(1), '11:00'), 'Mia', 'a tie (2 and 2) to the one added first: Mia');
reset role;
create temp table kept as select id, user_id from calendar_members where calendar_id = pg_temp.cal('eq');
grant select on kept to authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select calendar_members_set(pg_temp.cal('eq'), jsonb_build_array(
    jsonb_build_object('user_id', '11111111-1111-1111-1111-111111111111', 'schedule_id', pg_temp.hours('11111111-1111-1111-1111-111111111111'), 'priority', 1),
    jsonb_build_object('user_id', '44444444-4444-4444-4444-444444444444', 'schedule_id', pg_temp.hours('44444444-4444-4444-4444-444444444444'), 'priority', 2),
    jsonb_build_object('user_id', '55555555-5555-5555-5555-555555555555', 'schedule_id', pg_temp.hours('55555555-5555-5555-5555-555555555555'))))$$,
  'Tia joins the equal calendar');
reset role;
select is((select count(*) from calendar_members m join kept k on k.id = m.id where m.calendar_id = pg_temp.cal('eq')), 2::bigint,
  'the members already on it keep their rows (their place and count)');
select is((select priority from calendar_members where calendar_id = pg_temp.cal('eq') and user_id = '44444444-4444-4444-4444-444444444444'), 2::smallint,
  'and their priority changes in place');
select is((select joined_count_base from calendar_members where calendar_id = pg_temp.cal('eq') and user_id = '55555555-5555-5555-5555-555555555555'), 2,
  'Tia starts at the lowest count (Sam''s 2), so she does not take every booking until she catches up');
select is(pg_temp.order_of('eq'), 'Sam, Tia, Mia', 'Sam and Tia tie at 2 (Sam was added first), Mia has 3');
-- the team's cancel counts, the customer's does not
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select appointment_cancel((select id from appointments where calendar_id = pg_temp.cal('eq') and starts_at = pg_temp.at(pg_temp.day(1), '09:00')))$$,
  'an owner cancels Sam''s 9:00');
reset role;
select is((select cancelled_by_staff from appointments where calendar_id = pg_temp.cal('eq') and starts_at = pg_temp.at(pg_temp.day(1), '09:00')), true,
  'a cancel by the team is marked so');
select is(pg_temp.order_of('eq'), 'Sam, Tia, Mia', 'and still counts');
set local role service_role;
select lives_ok($$select appointment_cancel((select id from appointments where calendar_id = pg_temp.cal('eq') and starts_at = pg_temp.at(pg_temp.day(1), '10:00')),
                                            'Cancelled by the customer')$$, 'the customer cancels Sam''s 10:00 through their link (the service role)');
reset role;
select is((select cancelled_by_staff from appointments where calendar_id = pg_temp.cal('eq') and starts_at = pg_temp.at(pg_temp.day(1), '10:00')), false,
  'a cancel by the customer is not');
select is(pg_temp.order_of('eq'), 'Sam, Tia, Mia', 'Sam is first by 1 now (1, 2, 3)');
select is((select string_agg(p.prosrc, '') ~ 'round_robin_order' from pg_proc p where p.proname = 'appointment_book'), true,
  'appointment_book chooses by the calendar''s order');

-- people put on in one save are added in the list's order (the e2e found a save's new rows in another order: the "added first" tie-break)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select calendar_members_set(pg_temp.cal('fresh'), jsonb_build_array(
    jsonb_build_object('user_id', '55555555-5555-5555-5555-555555555555', 'schedule_id', pg_temp.hours('55555555-5555-5555-5555-555555555555')),
    jsonb_build_object('user_id', '44444444-4444-4444-4444-444444444444', 'schedule_id', pg_temp.hours('44444444-4444-4444-4444-444444444444'))))$$,
  'Tia, then Sam, on a new equal calendar in one save');
reset role;
select is(pg_temp.order_of('fresh'), 'Tia, Sam', 'nobody has a booking: the first in the list is the one added first');

-- ---------------------------------------------------------------- 5. two bookers for one start, and the preview

-- (two sessions racing are in tests/integration/calendars.test.ts; here one after the other, as the second sees the first under the locks)
create temp table two as select pg_temp.book('rr', pg_temp.day(2), '09:00') as who;
insert into two select pg_temp.book('rr', pg_temp.day(2), '09:00');
select is((select count(distinct who) from two), 2::bigint, 'two bookings of one start go to two different people');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is(cardinality(calendar_next_up(pg_temp.cal('rr'))), 3, 'an owner reads who gets the next booking, in order');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select throws_ok($$select calendar_next_up(pg_temp.cal('rr'))$$, 'BK002', null, 'another agency''s owner cannot (the same as an unknown calendar)');
reset role;

-- ---------------------------------------------------------------- 6. reassign

update fx set b1 = (select id from appointments where calendar_id = pg_temp.cal('rr') and starts_at = pg_temp.at(mon, '10:00')
                      and assigned_user_id = '44444444-4444-4444-4444-444444444444'),
              b2 = (select id from appointments where calendar_id = pg_temp.cal('rr') and starts_at = pg_temp.at(pg_temp.day(2), '09:00') order by id limit 1);
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_reassign((select b1 from fx), '55555555-5555-5555-5555-555555555555')$$, 'CR007', null,
  'staff cannot reassign, even their own booking');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
select throws_ok($$select appointment_reassign((select b1 from fx), '11111111-1111-1111-1111-111111111111')$$, 'BK026', null,
  'the slot is checked again for the new person: Mia has a booking at 10:00 Monday');
select throws_ok($$select appointment_reassign((select b1 from fx), '55555555-5555-5555-5555-555555555555')$$, 'BK018', null,
  'nor Tia: free then, but at her daily max (fix round 1, m1: the calendar''s rule, named, as Book anyway names it)');
select throws_ok($$select appointment_reassign((select b1 from fx), '66666666-6666-6666-6666-666666666666')$$, 'BK007', null,
  'a calendar that is on gives it only to someone on it');
select throws_ok($$select appointment_reassign((select b1 from fx), '33333333-3333-3333-3333-333333333333')$$, 'CR038', null,
  'never to someone who does not work on the client');
select throws_ok($$select appointment_reassign((select b1 from fx), '44444444-4444-4444-4444-444444444444')$$, '22023', null,
  'nor to the person it is with');
-- fix round 1 (m1): Assign anyway, past the daily max, with a reason; never past a booking of theirs then (above: BK026 even so)
select throws_ok($$select appointment_reassign((select b1 from fx), '55555555-5555-5555-5555-555555555555', p_anyway => true)$$, '22023', null,
  'Assign anyway needs a reason');
select throws_ok($$select appointment_reassign((select b1 from fx), '11111111-1111-1111-1111-111111111111', p_anyway => true, p_reason => 'Cover')$$, 'BK026', null,
  'and never goes past a booking the person has then');
select lives_ok($$select appointment_reassign((select b1 from fx), '55555555-5555-5555-5555-555555555555', p_anyway => true, p_reason => 'Tia covers Sam')$$,
  'Assign anyway, with a reason, gives Sam''s Monday 10:00 to Tia past her daily max');
reset role;
select is((select assigned_user_id from appointments where id = (select b1 from fx)), '55555555-5555-5555-5555-555555555555'::uuid, 'it is Tia''s');
select is((select count(*) from audit_log l where l.action = 'appointment.reassigned' and l.object_id = (select b1 from fx)::text
             and l.before ->> 'person' = '44444444-4444-4444-4444-444444444444' and l.after ->> 'person' = '55555555-5555-5555-5555-555555555555'
             and l.after ->> 'reason' = 'Tia covers Sam' and l.after ->> 'outside' = 'BK018'), 1::bigint,
  'the audit log keeps who had it, who has it, the reason and the rule it went past');
select is((select count(*) from notifications n where n.user_id = '44444444-4444-4444-4444-444444444444' and n.text like 'rr, %: given to Tia Third'), 1::bigint,
  'fix round 1 (m8): Sam, who had it, is told it went to Tia');
create temp table before_jobs as select coalesce((select gen from private.google_event_jobs where appointment_id = (select b2 from fx)), 0) as gen;
create temp table moving as select (select assigned_user_id from appointments where id = (select b2 from fx)) as was,
  (select m from unnest(array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555555']::uuid[]) m
   where not exists (select 1 from appointments a where a.assigned_user_id = m and a.starts_at = pg_temp.at(pg_temp.day(2), '09:00') and a.status <> 'cancelled')
   order by m limit 1) as to_whom;
alter table moving add column told bigint;
update moving set told = (select count(*) from notifications n where n.user_id = moving.to_whom);
grant select on moving to authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select appointment_reassign((select b2 from fx), (select to_whom from moving))$$, 'an owner gives Wednesday''s booking to the person free then');
reset role;
select is((select assigned_user_id from appointments where id = (select b2 from fx)), (select to_whom from moving), 'it is theirs now');
select is((select count(*) from notifications n where n.user_id = (select to_whom from moving)), (select told + 1 from moving),
  'and they are told, as for a booking');
select ok((select gen from private.google_event_jobs where appointment_id = (select b2 from fx)) > (select gen from before_jobs),
  'Google Calendar follows through the write-back job');
select is((select count(*) from private.automation_events e where e.kind = 'appointment.changed' and e.subject_id = (select b2 from fx)), 0::bigint,
  'the time did not change, so no appointment.changed (no "your visit moved" message)');
select is((select count(*) from notifications n where n.user_id = '11111111-1111-1111-1111-111111111111' and n.text like '%given to%'), 0::bigint,
  'Mia gave her own booking away: she is not told of it');
-- fix round 1 (m1): only the notice and the booking window are waived. With a notice of 30 days every booking here is inside it: the
-- person's daily max still counts, their hours too, and someone free then still takes it
update calendars set min_notice_min = 43200 where slug = 'rr';
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select a, ka, 'rr', pg_temp.at(pg_temp.day(1), '13:00'), pg_temp.at(pg_temp.day(1), '14:00'), pg_temp.cal('rr'), '44444444-4444-4444-4444-444444444444' from fx;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_reassign((select id from appointments where calendar_id = pg_temp.cal('rr') and starts_at = pg_temp.at((select mon from fx), '11:00')),
                                               '55555555-5555-5555-5555-555555555555')$$, 'BK018', null,
  'inside the notice, Tia''s daily max still counts (Monday 11:00)');
select throws_ok($$select appointment_reassign((select id from appointments where calendar_id = pg_temp.cal('rr') and starts_at = pg_temp.at(pg_temp.day(1), '13:00')),
                                               '11111111-1111-1111-1111-111111111111')$$, 'BK014', null,
  'and Mia''s hours do (Tuesday 13:00 is after her 9 to 12)');
select lives_ok($$select appointment_reassign((select id from appointments where calendar_id = pg_temp.cal('rr') and starts_at = pg_temp.at(pg_temp.day(2), '09:00')
                                                 and assigned_user_id = '44444444-4444-4444-4444-444444444444'), '11111111-1111-1111-1111-111111111111')$$,
  'Sam''s Wednesday 9:00 goes to Mia, free then: the notice is waived for a hand-off');
reset role;
update calendars set min_notice_min = 0 where slug = 'rr';

-- ---------------------------------------------------------------- 7. calendar_groups: members read, owners and admins manage

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select calendar_group_save((select a from fx), null, '{"name": "Visits", "slug": "visits"}', array[pg_temp.cal('rr')])$$, 'CR007', null,
  'staff cannot make a group');
select throws_ok($$insert into calendar_groups (client_id, name, slug) select a, 'x', 'x' from fx$$, '42501', null, 'nor write the table');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
update fx set g = calendar_group_save((select a from fx), null, '{"name": "Visits", "slug": "visits", "description": "Pick a visit"}',
                                      array[pg_temp.cal('rr'), pg_temp.cal('pers'), pg_temp.cal('off'), pg_temp.cal('nobody')]);
select is((select array_agg(slug order by slug) from calendars where group_id = (select g from fx)), array['nobody', 'off', 'pers', 'rr'],
  'an owner makes a group of four calendars');
select throws_ok($$select calendar_group_save((select a from fx), null, '{"name": "Again", "slug": "visits"}', '{}')$$, '23505', null,
  'a link part is used once per client');
select throws_ok($$select calendar_group_save((select a from fx), (select g from fx), '{"name": "Visits", "slug": "visits"}',
                                               array[(select theirs from fx)])$$, 'BK002', null,
  'another client''s calendar is not found');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
select is((select count(*) from calendar_groups), 1::bigint, 'staff of the client read its groups');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select is((select count(*) from calendar_groups), 0::bigint, 'another agency''s owner reads none');
reset role;
insert into calendar_groups (client_id, name, slug) select id, 'Theirs', 'theirs' from clients where name = 'C';
insert into calendar_groups (client_id, name, slug, active) select a, 'Closed', 'closed', false from fx;
insert into calendar_groups (client_id, name, slug) select a, 'Empty', 'empty' from fx;
update calendars set group_id = (select id from calendar_groups where slug = 'closed') where slug = 'dee';
update calendars set group_id = (select id from calendar_groups where slug = 'empty') where slug = 'eq';
update calendars set active = false where slug = 'eq';

-- ---------------------------------------------------------------- 8. the group page: the calendars it books, and no oracle

set local role service_role;
select is((select jsonb_agg(jsonb_build_object('slug', x ->> 'slug', 'person', x ->> 'person', 'min', x -> 'duration_min') order by x ->> 'slug')
           from jsonb_array_elements(booking_group_view('a', 'visits') -> 'calendars') x),
  '[{"min": 60, "slug": "pers", "person": "Sam"}, {"min": 60, "slug": "rr", "person": null}]'::jsonb,
  'the group page lists the calendars its page books (not one that is off, nor one with nobody on it), with the first name for a personal one only');
select is(booking_group_view('a', 'visits') ->> 'name', 'Visits', 'and the group''s name');
select is((select count(*) from (values (booking_group_view('zz', 'visits')), (booking_group_view('a', 'nope')), (booking_group_view('a', 'closed')),
                                        (booking_group_view('a', 'empty')), (booking_group_view('a', 'theirs')), (booking_group_view('c', 'visits'))) v (x)
           where x is null), 6::bigint,
  'an unknown business or group, a group turned off, one with nothing to book and another business''s group: the same null');
select isnt(booking_page_view('a', 'rr'), null, 'a round robin calendar has its booking page');
select is(booking_page_book(pg_temp.cal('rr'), pg_temp.at(pg_temp.day(3), '09:00'),
                            '{"name": "Pat Booker", "phone": "+13125550177", "email": "pat@example.test"}', 'America/Chicago', '{}', null) ->> 'with',
  'Sam', 'the page''s booking says who took it: the first in line (Thursday, nobody booked yet; Sam now has the fewest in 30 days)');
reset role;
select ok(not has_function_privilege('authenticated', 'public.booking_group_view(text, text)', 'execute')
          and not has_function_privilege('anon', 'public.booking_group_view(text, text)', 'execute')
          and has_function_privilege('service_role', 'public.booking_group_view(text, text)', 'execute'),
  'the group page''s read is the service role''s only');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select calendar_group_delete((select g from fx))$$, 'an owner deletes the group');
reset role;
select is((select count(*) from calendars where slug in ('rr', 'pers', 'off', 'nobody') and group_id is null), 4::bigint, 'its calendars stay, in no group');

-- ---------------------------------------------------------------- 9. C193: someone who leaves the client leaves its calendars

create temp table s_visits as select count(*) as n from appointments where assigned_user_id = '44444444-4444-4444-4444-444444444444' and starts_at > now();
create temp table places as select user_id, count(*) as n from calendar_members group by user_id;
grant select on places to authenticated;
-- fix round 1 (I2): narrowed, not gone. Sam taken off client B only keeps every place on A; Tia made an admin keeps hers
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select set_client_assignments((select m.id from agency_members m where m.user_id = '44444444-4444-4444-4444-444444444444'), array[(select a from fx)])$$,
  'an owner takes Sam off client B only');
select lives_ok($$select set_member_role((select m.id from agency_members m where m.user_id = '55555555-5555-5555-5555-555555555555'), 'admin')$$,
  'and makes Tia an admin (her assignment goes: admins reach every client)');
reset role;
set constraints all immediate;
select is((select count(*) from calendar_members where user_id = '44444444-4444-4444-4444-444444444444'), (select n from places where user_id = '44444444-4444-4444-4444-444444444444'),
  'Sam keeps every place on client A');
select is((select active from calendars where slug = 'pers'), true, 'and his personal calendar there stays on');
select is((select count(*) from calendar_members where user_id = '55555555-5555-5555-5555-555555555555'), (select n from places where user_id = '55555555-5555-5555-5555-555555555555'),
  'Tia, an admin now, keeps hers');
set constraints all deferred; -- as in each request of the app: the role's trigger waits for the end of the change
set local role authenticated;
select lives_ok($$select set_member_role((select m.id from agency_members m where m.user_id = '55555555-5555-5555-5555-555555555555'), 'staff', array[(select a from fx)])$$,
  'and makes her staff again, assigned to client A');
reset role;
set constraints all immediate;
select is((select count(*) from calendar_members where user_id = '55555555-5555-5555-5555-555555555555'), (select n from places where user_id = '55555555-5555-5555-5555-555555555555'),
  'she keeps her places: her assignment to A is read too (a role change looks at every client of the agency)');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select set_client_assignments((select m.id from agency_members m where m.user_id = '44444444-4444-4444-4444-444444444444'), '{}')$$,
  'an owner takes Sam off client A (the trigger works from a member''s session)');
reset role;
select is((select count(*) from calendar_members m join calendars k on k.id = m.calendar_id
           where m.user_id = '44444444-4444-4444-4444-444444444444' and k.type <> 'personal'), 0::bigint,
  'Sam is on none of its round robin, service menu or class calendars');
select is((select active from calendars where slug = 'pers'), false, 'Sam''s personal calendar is turned off');
select is((select count(*) from appointments where assigned_user_id = '44444444-4444-4444-4444-444444444444' and starts_at > now()), (select n from s_visits),
  'Sam''s bookings ahead are kept, still with Sam');
select is((select a from fx) in (select private.client_ids_of('44444444-4444-4444-4444-444444444444')), false,
  'and are flagged: their person no longer reaches the client');
select is((select count(*) from audit_log l where l.action = 'calendar.turned_off' and l.object_id = pg_temp.cal('pers')::text), 1::bigint,
  'the audit log says the calendar was turned off');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select set_member_role((select m.id from agency_members m where m.user_id = '66666666-6666-6666-6666-666666666666'), 'staff', '{}')$$,
  'an admin made staff with no clients');
reset role;
set constraints all immediate;
select is((select count(*) from calendar_members where user_id = '66666666-6666-6666-6666-666666666666'), 0::bigint,
  'leaves the calendars too (checked at the end of the change, once their new clients are given)');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select remove_member((select m.id from agency_members m where m.user_id = '55555555-5555-5555-5555-555555555555'))$$, 'an owner removes Tia');
reset role;
set constraints all immediate;
select is((select count(*) from calendar_members where user_id = '55555555-5555-5555-5555-555555555555'), 0::bigint, 'Tia is on no calendar of the client');
select is((select count(*) from calendar_members where user_id = '11111111-1111-1111-1111-111111111111'), 2::bigint, 'the owner stays on hers');

-- ---------------------------------------------------------------- 11. fix round 1: reassigning a flagged booking (I1, m2) and C193's personal calendar (m9)

-- Sam's Friday visits: on his personal calendar (now off) and on none. Each goes to anyone on the client who is free then
update fx set b1 = (select id from appointments where title = 'Friday on pers'), b2 = (select id from appointments where title = 'Friday, no calendar');
insert into appointments (client_id, contact_id, title, starts_at, ends_at, assigned_user_id)
  select a, ka, 'Mia busy', pg_temp.at(pg_temp.day(4), '10:00'), pg_temp.at(pg_temp.day(4), '11:00'), '11111111-1111-1111-1111-111111111111' from fx;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_reassign((select b1 from fx), '11111111-1111-1111-1111-111111111111')$$, 'BK026', null,
  'a calendar that is off: not to Mia, who has a visit then');
reset role;
update appointments set status = 'cancelled' where title = 'Mia busy';
update calendar_busy set busy = busy + tstzmultirange(tstzrange(pg_temp.at(pg_temp.day(4), '10:00'), pg_temp.at(pg_temp.day(4), '12:00')))
  where user_id = '11111111-1111-1111-1111-111111111111';
set local role authenticated;
select throws_ok($$select appointment_reassign((select b1 from fx), '11111111-1111-1111-1111-111111111111')$$, 'BK026', null,
  'nor while she is busy in Google then');
select throws_ok($$select appointment_reassign((select b2 from fx), '11111111-1111-1111-1111-111111111111')$$, 'BK026', null,
  'fix round 1 (m2): a booking with no calendar reads her Google busy times too');
reset role;
update calendar_busy set busy = '{}' where user_id = '11111111-1111-1111-1111-111111111111';
set local role authenticated;
select lives_ok($$select appointment_reassign((select b1 from fx), '11111111-1111-1111-1111-111111111111')$$, 'free then: Sam''s visit goes to Mia');
select lives_ok($$select appointment_reassign((select b2 from fx), '11111111-1111-1111-1111-111111111111')$$, 'and the one on no calendar too');
-- fix round 1 (m9): the calendar of someone who left cannot be turned on again, in words
select throws_ok($$select calendar_archive(pg_temp.cal('pers'), false)$$, 'BK027', null, 'Sam''s personal calendar cannot be turned on again');
select throws_ok($$select calendar_save((select a from fx), pg_temp.cal('pers'),
                     '{"name": "pers", "slug": "pers", "type": "personal", "owner_user_id": "44444444-4444-4444-4444-444444444444", "active": true}')$$, 'BK027', null,
  'nor by saving it as on');
select lives_ok($$select calendar_save((select a from fx), pg_temp.cal('pers'),
                     '{"name": "pers", "slug": "pers", "type": "personal", "owner_user_id": "44444444-4444-4444-4444-444444444444", "active": false}')$$,
  'it can still be saved while it is off');
reset role;
select is((select assigned_user_id from appointments where id = (select b1 from fx)), '11111111-1111-1111-1111-111111111111'::uuid, 'Sam''s Friday visit is Mia''s');

-- ---------------------------------------------------------------- 10. security

select ok((select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
           from pg_proc p where p.proname in ('calendar_save', 'calendar_members_set', 'appointment_book', 'appointment_reassign', 'calendar_group_save',
                                               'calendar_group_delete', 'booking_page_book', 'booking_group_view', 'calendar_next_up', 'round_robin_order',
                                               'round_robin_counts', 'calendar_person_left', 'calendar_people_left', 'calendar_archive', 'calendar_rule_broken')),
  'every function made or re-created here is a definer with an empty search_path');
select is((select count(*) from pg_proc where proname in ('calendar_save', 'calendar_members_set', 'appointment_book', 'booking_page_book', 'booking_page_open',
                                                       'appointment_reassign', 'calendar_rule_broken', 'calendar_archive', 'calendar_person_left')),
  9::bigint, 'no overloads');

select * from finish();
rollback;
