begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(190);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration runs,
-- manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back. The
-- delete sits in a guard block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R5d-2 (D11): repeating bookings. Fixtures (superuser; rolled back):
-- M = owner of agency 1   S = staff of agency 1, assigned to A, the calendar's person   O = owner of agency 2
-- Client A (agency 1, America/Chicago) and C (agency 2). On A: contact ka (Kim Avery, with an email); S's schedule (Monday to Friday 9 to
-- 5); calendar visit (personal, S, 60 minutes every 60, service "Diagnostic visit" 60, notice 0, 365 days ahead) and paid (personal, S, a
-- service with a deposit). mon is the Monday 7 to 13 days ahead.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('33333333-3333-3333-3333-333333333333');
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
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name, last_name, phone, email)
  select id, 'Kim', 'Avery', '+13125550101', 'ka@example.test' from clients where name = 'A';
set local engine.bulk = off;
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select id, '44444444-4444-4444-4444-444444444444', 'S', 'America/Chicago' from clients where name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d;
insert into services (client_id, name, duration_min) select id, 'Diagnostic visit', 60 from clients where name = 'A';
insert into services (client_id, name, duration_min, price_cents, deposit_cents) select id, 'Paid visit', 60, 10000, 2000 from clients where name = 'A';
insert into calendars (client_id, name, slug, type, owner_user_id, service_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select c.id, v.n, v.s, 'personal', '44444444-4444-4444-4444-444444444444',
         (select s.id from services s where s.name = v.svc), 60, 60, 0, 365
  from clients c, (values ('Visit', 'visit', 'Diagnostic visit'), ('Paid', 'paid', 'Paid visit')) v (n, s, svc)
  where c.name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k, availability_schedules s;

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ka,
       (select id from calendars where slug = 'visit') as visit, (select id from calendars where slug = 'paid') as paid,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon,
       null::jsonb as r1, null::bigint as s1, null::bigint as s2, null::bigint as s3, null::bigint as s4;
grant select, update on fx to authenticated, service_role;

create function pg_temp.at(p_day date, p_time time) returns timestamptz language sql as $$ select (p_day + p_time) at time zone 'America/Chicago' $$;
create function pg_temp.local(p_at timestamptz) returns timestamp language sql as $$ select p_at at time zone 'America/Chicago' $$;
create function pg_temp.events(p_kind text, p_id bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = p_kind and e.subject_type = 'appointment' and e.subject_id = p_id
$$;
create function pg_temp.visit(p_series bigint, p_index int) returns bigint language sql as $$
  select a.id from appointments a where a.series_id = p_series and a.series_index = p_index
$$;
create function pg_temp.held(p_id bigint) returns boolean language sql as $$ select exists (select 1 from private.series_holds h where h.appointment_id = p_id) $$;
create function pg_temp.alerts(p_user uuid) returns bigint language sql as $$ select count(*) from notifications n where n.user_id = p_user $$;
-- a rule's place n (local wall time), with the rule given as JSON from visit 1 at p_first
create function pg_temp.place(p_rule jsonb, p_first timestamp, n int) returns timestamp language sql as $$
  select private.series_local_at(private.series_rule(p_rule, p_first, 'America/Chicago'), n)
$$;
create function pg_temp.book(p_rule jsonb, p_at timestamptz, p_taken text default 'skip', p_dry boolean default false, p_cal bigint default null)
returns jsonb language sql as $$
  select appointment_series_book(coalesce(p_cal, (select visit from fx)), p_at, (select ka from fx), null, null, '44444444-4444-4444-4444-444444444444',
                                 null, null, null, false, p_rule, p_taken, p_dry)
$$;
create function pg_temp.as_m() returns void language sql as $$
  select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}', true);
  select set_config('role', 'authenticated', true);
$$;

-- ---------------------------------------------------------------- 1. places (the rule)

select is(array(select pg_temp.place('{"freq":"weekly","every":1,"weekdays":[1,3]}', '2027-01-04 09:00', n)::text from generate_series(1, 5) n),
          array['2027-01-04 09:00:00', '2027-01-06 09:00:00', '2027-01-11 09:00:00', '2027-01-13 09:00:00', '2027-01-18 09:00:00'],
          'weekly on Monday and Wednesday: each chosen day, week after week');
select is(array(select pg_temp.place('{"freq":"weekly","every":2,"weekdays":[2,4]}', '2027-01-07 09:00', n)::text from generate_series(1, 4) n),
          array['2027-01-07 09:00:00', '2027-01-19 09:00:00', '2027-01-21 09:00:00', '2027-02-02 09:00:00'],
          'every 2 weeks on Tuesday and Thursday from a Thursday: that week''s Thursday, then the chosen days every other week');
select is(array(select pg_temp.place('{"freq":"daily","every":3}', '2027-01-30 08:30', n)::text from generate_series(1, 3) n),
          array['2027-01-30 08:30:00', '2027-02-02 08:30:00', '2027-02-05 08:30:00'], 'every 3 days');
select is(array(select pg_temp.place('{"freq":"monthly","every":1,"month_by":"day"}', '2027-01-31 10:00', n)::text from generate_series(1, 4) n),
          array['2027-01-31 10:00:00', '2027-02-28 10:00:00', '2027-03-31 10:00:00', '2027-04-30 10:00:00'],
          'monthly on the 31st: a shorter month takes its last day [A], and the 31st comes back');
select is(pg_temp.place('{"freq":"monthly","every":1,"month_by":"day"}', '2028-01-29 10:00', 2)::text, '2028-02-29 10:00:00', 'the 29th in a leap February');
select is(array(select pg_temp.place('{"freq":"monthly","every":1,"month_by":"weekday"}', '2027-01-12 09:00', n)::text from generate_series(1, 3) n),
          array['2027-01-12 09:00:00', '2027-02-09 09:00:00', '2027-03-09 09:00:00'], 'monthly on the second Tuesday');
select is(array(select pg_temp.place('{"freq":"monthly","every":1,"month_by":"weekday"}', '2027-01-29 09:00', n)::text from generate_series(1, 4) n),
          array['2027-01-29 09:00:00', '2027-02-26 09:00:00', '2027-03-26 09:00:00', '2027-04-30 09:00:00'],
          'monthly on a fifth Friday: the month''s last Friday [A]');
select is(array(select pg_temp.place('{"freq":"monthly","every":3,"month_by":"day"}', '2026-11-15 09:00', n)::text from generate_series(1, 3) n),
          array['2026-11-15 09:00:00', '2027-02-15 09:00:00', '2027-05-15 09:00:00'], 'every 3 months');
select is(pg_temp.place('{"freq":"weekly","every":1,"weekdays":[1],"count":3}', '2027-01-04 09:00', 4), null, 'a count of 3 has no place 4');
select is(pg_temp.place('{"freq":"weekly","every":1,"weekdays":[1],"count":3}', '2027-01-04 09:00', 3)::text, '2027-01-18 09:00:00', 'and has place 3');
select is(pg_temp.place('{"freq":"weekly","every":1,"weekdays":[1],"until":"2027-01-18"}', '2027-01-04 09:00', 3)::text, '2027-01-18 09:00:00',
          'until a day: that day is the last');
select is(pg_temp.place('{"freq":"weekly","every":1,"weekdays":[1],"until":"2027-01-18"}', '2027-01-04 09:00', 4), null, 'and nothing after it');
create function pg_temp.cut_place(n int) returns timestamp language plpgsql as $$
declare
  s public.appointment_series := private.series_rule('{"freq":"daily","every":1}', '2027-01-04 09:00', 'America/Chicago');
begin
  s.last_index := 2; -- cut after place 2 ("this and following" from place 3)
  return private.series_local_at(s, n);
end $$;
select is(array[pg_temp.cut_place(2)::text, pg_temp.cut_place(3)::text], array['2027-01-05 09:00:00', null], 'a series cut after place 2 has no place 3');
-- the clock changes (America/Chicago: 2027-03-14 forward, 2026-11-01 back)
select is((pg_temp.place('{"freq":"weekly","every":1,"weekdays":[1]}', '2027-03-08 09:00', 2) at time zone 'America/Chicago')
          - (pg_temp.place('{"freq":"weekly","every":1,"weekdays":[1]}', '2027-03-08 09:00', 1) at time zone 'America/Chicago'),
          interval '6 days 23:00:00', 'across the spring change 9:00 stays 9:00 (the week is an hour shorter)');
select is((pg_temp.place('{"freq":"weekly","every":1,"weekdays":[1]}', '2026-10-26 09:00', 2) at time zone 'America/Chicago')
          - (pg_temp.place('{"freq":"weekly","every":1,"weekdays":[1]}', '2026-10-26 09:00', 1) at time zone 'America/Chicago'),
          interval '7 days 01:00:00', 'and across the autumn change (an hour longer)');
select is(((pg_temp.place('{"freq":"daily","every":1}', '2027-03-13 02:30', 2) at time zone 'America/Chicago') at time zone 'America/Chicago')::text,
          '2027-03-14 03:30:00', 'a 2:30 the spring change skips is read as 3:30 [A]');
select is(((pg_temp.place('{"freq":"daily","every":1}', '2026-10-31 01:30', 2) at time zone 'America/Chicago') at time zone 'UTC')::text,
          '2026-11-01 07:30:00', 'fix 1 (M12): a 1:30 the autumn change repeats is its standard-time instant [A]');
-- the rule's checks (BK032)
select throws_ok($$select private.series_rule('{"freq":"weekly","every":1,"weekdays":[2]}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null,
                 'a weekly rule takes the first visit''s own day');
select throws_ok($$select private.series_rule('{"freq":"weekly","every":13,"weekdays":[1]}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null,
                 'every 13 weeks is past the limit [A]');
select throws_ok($$select private.series_rule('{"freq":"daily","every":31}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null, 'every 31 days too');
select throws_ok($$select private.series_rule('{"freq":"yearly","every":1}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null, 'yearly is no rule here');
select throws_ok($$select private.series_rule('{"freq":"monthly","every":1}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null,
                 'monthly needs the day of the month');
select throws_ok($$select private.series_rule('{"freq":"daily","every":1,"until":"2027-01-04"}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null,
                 'its last day is after the first visit');
select throws_ok($$select private.series_rule('{"freq":"daily","every":1,"until":"2032-01-05"}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null,
                 'and within 5 years [A]');
select throws_ok($$select private.series_rule('{"freq":"daily","every":1,"until":"2027-02-30"}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null,
                 'a day that does not exist');
select throws_ok($$select private.series_rule('{"freq":"daily","every":1,"until":"2027-03-01","count":3}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null,
                 'a last day or a count, not both');
select throws_ok($$select private.series_rule('{"freq":"daily","every":1,"count":1}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null,
                 'a count of at least 2');
select throws_ok($$select private.series_rule('{"freq":"daily","every":1,"count":"x"}', '2027-01-04 09:00', 'America/Chicago')$$, 'BK032', null,
                 'a count that is a number');

-- ---------------------------------------------------------------- 2. booking a series (the Book dialog)

select pg_temp.as_m();
update fx set r1 = pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1,3],"count":6}', pg_temp.at((select mon from fx), '10:00'), 'skip', true);
reset role;
select is((select count(*) from appointments), 0::bigint, 'a plan (dry run) books nothing');
select is((select count(*) from appointment_series), 0::bigint, 'and makes no series');
select is(jsonb_array_length((select r1 from fx) -> 'visits'), 5, 'it lists the 5 visits after the first');
select is((select r1 ? 'series_id' from fx), false, 'and names no series');

select pg_temp.as_m();
update fx set r1 = pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1,3],"count":6}', pg_temp.at((select mon from fx), '10:00'));
reset role;
update fx set s1 = (r1 ->> 'series_id')::bigint;
select is((select array_agg(pg_temp.local(a.starts_at)::text order by a.series_index) from appointments a where a.series_id = (select s1 from fx)),
          (select array_agg(((mon + d) + time '10:00')::text order by d) from fx, unnest(array[0, 2, 7, 9, 14, 16]) d),
          'six visits: Mondays and Wednesdays at 10:00, in place order');
select is((select array_agg(a.series_index order by a.series_index) from appointments a where a.series_id = (select s1 from fx)), array[1, 2, 3, 4, 5, 6],
          'each with its place');
select is((select count(*) from appointments a where a.series_id = (select s1 from fx)
           and a.assigned_user_id = '44444444-4444-4444-4444-444444444444' and a.title = 'Diagnostic visit' and a.ends_at - a.starts_at = interval '1 hour'
           and a.booked_via = 'staff' and a.contact_id = (select ka from fx)), 6::bigint, 'every visit an ordinary appointment: the person, the service, its length');
select is((select row(s.freq, s.every, s.weekdays, s.max_count, s.timezone, s.status, s.made_index, s.taken, s.booked_via, s.created_by)::text
           from appointment_series s where s.id = (select s1 from fx)),
          row('weekly', 1, '{1,3}'::smallint[], 6, 'America/Chicago', 'ended', 6, 'skip', 'staff', '11111111-1111-1111-1111-111111111111'::uuid)::text,
          'the series: its rule, the client''s zone, all made (so ended), who made it');
select is((select count(*) from appointments a where a.series_id = (select s1 from fx) and pg_temp.held(a.id)), 5::bigint,
          'the visits after the first are held (not announced yet)');
select is((select sum(pg_temp.events('appointment.booked', a.id)) from appointments a where a.series_id = (select s1 from fx)), 1::numeric,
          'one appointment.booked: the first visit''s (so one confirmation, and its reminders)');
select is(pg_temp.alerts('44444444-4444-4444-4444-444444444444'), 1::bigint, 'the person hears of the series once');
select is((select count(*) from activities v where v.contact_id = (select ka from fx) and v.body ->> 'text' = 'Repeating booking "Diagnostic visit" made: 6 visits so far'),
          1::bigint, 'the contact''s timeline says it once');

-- open-ended: the horizon (24 ahead, 13 months [A])
select pg_temp.as_m();
update fx set s2 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[2]}', pg_temp.at((select mon from fx) + 1, '13:00')) ->> 'series_id')::bigint;
update fx set s3 = (pg_temp.book('{"freq":"monthly","every":1,"month_by":"weekday"}', pg_temp.at((select mon from fx) + 3, '15:00')) ->> 'series_id')::bigint;
reset role;
select is((select count(*) from appointments a where a.series_id = (select s2 from fx)), 24::bigint, 'an open weekly series: 24 visits ahead');
select is((select row(s.status, s.made_index)::text from appointment_series s where s.id = (select s2 from fx)), row('active', 24)::text,
          'it stays on for the tick to add more');
select is((select count(*) from appointments a where a.series_id = (select s3 from fx)), 13::bigint,
          'an open monthly series (on that Thursday of the month): what falls within 13 months');
select is((select count(distinct pg_temp.local(a.starts_at)::time) from appointments a where a.series_id = (select s2 from fx)), 1::bigint,
          'across the spring change every visit is at 1:00 PM local');
select ok((select bool_or(pg_temp.local(a.starts_at)::date > '2027-03-14') and bool_or(pg_temp.local(a.starts_at)::date < '2027-03-14')
           from appointments a where a.series_id = (select s2 from fx)), 'and the series does cross it');

-- refused
select pg_temp.as_m();
select throws_ok($$select pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1],"count":3}', pg_temp.at((select mon from fx) + 7, '11:00'), 'skip', false, (select paid from fx))$$,
                 'BK033', null, 'a service with a deposit is refused for a series (a carry)');
select throws_ok($$select appointment_series_start(pg_temp.visit((select s1 from fx), 2), '{"freq":"daily","every":1,"count":2}', 'skip')$$, 'BK034', null,
                 'a visit that repeats already cannot start another series');
select throws_ok($$select pg_temp.book('{"freq":"weekly","every":1,"weekdays":[2],"count":3}', pg_temp.at((select mon from fx), '16:00'))$$, 'BK032', null,
                 'a rule whose days miss the first visit''s');
select throws_ok($$select pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1],"count":3}', pg_temp.at((select mon from fx), '16:00'), 'later')$$, '22023', null,
                 'what happens to a taken time is skip or nearest');
reset role;
select is((select count(*) from appointments a where a.calendar_id = (select paid from fx)), 0::bigint, 'the refused series booked nothing, its first visit neither');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1],"count":3}', pg_temp.at((select mon from fx), '16:00'))$$, 'BK002', null,
                 'another agency''s owner reaches no calendar of A');
select throws_ok($$select appointment_series_change(pg_temp.visit((select s1 from fx), 2), 'all', 'cancel')$$, 'BK006', null,
                 'nor changes its visits');
reset role;

-- ---------------------------------------------------------------- 3. taken times

-- S has another appointment on the second Monday at 11:00, and Google busy the second Wednesday 11:00 to 12:00
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select a, ka, 'Other', pg_temp.at(mon + 7, '11:00'), pg_temp.at(mon + 7, '12:00'), visit, '44444444-4444-4444-4444-444444444444' from fx;
insert into person_google (client_id, user_id, scopes) select a, '44444444-4444-4444-4444-444444444444', array['https://www.googleapis.com/auth/calendar.events'] from fx;
insert into calendar_busy (client_id, user_id, busy, seen)
  select a, '44444444-4444-4444-4444-444444444444', tstzmultirange(tstzrange(pg_temp.at(mon + 9, '11:00'), pg_temp.at(mon + 9, '12:00'))), true from fx;
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Holiday', mon + 14, mon + 14 from fx;
select pg_temp.as_m();
update fx set r1 = pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1,3,6],"count":7}', pg_temp.at((select mon from fx), '11:00'), 'skip', true);
reset role;
select is((select jsonb_agg(jsonb_build_array(v ->> 'index', v ->> 'problem') order by (v ->> 'index')::int) from fx, jsonb_array_elements(r1 -> 'visits') v),
          '[["2", null], ["3", "BK014"], ["4", "TAKEN"], ["5", "BUSY"], ["6", "BK014"], ["7", "BK015"]]'::jsonb,
          'the plan names each taken time: their hours (a Saturday), another booking, Google busy, a closed day');
select pg_temp.as_m();
update fx set r1 = pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1,3,6],"count":7}', pg_temp.at((select mon from fx), '11:00'), 'nearest', true);
reset role;
select is((select jsonb_agg(jsonb_build_array(v ->> 'index', v ->> 'problem', v ->> 'moved', pg_temp.local((v ->> 'starts_at')::timestamptz)::time)
                            order by (v ->> 'index')::int)
           from fx, jsonb_array_elements(r1 -> 'visits') v where (v ->> 'index')::int in (3, 4, 5, 7)),
          '[["3", "BK014", "false", "11:00:00"], ["4", null, "true", "12:00:00"], ["5", null, "true", "12:00:00"], ["7", "BK015", "false", "11:00:00"]]'::jsonb,
          'nearest: the free time closest that day (10:00 is the first series'' visit, so 12:00); a day with none (a Saturday, a closed day) is still left out');
select pg_temp.as_m();
update fx set s4 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1,3,6],"count":7}', pg_temp.at((select mon from fx), '11:00'), 'nearest') ->> 'series_id')::bigint;
reset role;
select is((select array_agg(a.series_index order by a.series_index) from appointments a where a.series_id = (select s4 from fx)), array[1, 2, 4, 5],
          'made as planned: the places left out have no visit');
select is((select count(*) from appointments x join appointments y on x.id < y.id and x.assigned_user_id = y.assigned_user_id
           where x.status <> 'cancelled' and y.status <> 'cancelled' and tstzrange(x.starts_at, x.ends_at) && tstzrange(y.starts_at, y.ends_at)), 0::bigint,
          'never double-booked: no two of the person''s appointments overlap');

-- ---------------------------------------------------------------- 4. one announcement at a time (the tick)

select private.series_tick();
select is((select count(*) from appointments a where a.series_id = (select s1 from fx) and pg_temp.held(a.id)), 5::bigint,
          'the tick announces nothing while the series'' announced visit is ahead');
select pg_temp.as_m();
select appointment_cancel(pg_temp.visit((select s1 from fx), 1));
reset role;
select private.series_tick();
select is(pg_temp.events('appointment.booked', pg_temp.visit((select s1 from fx), 2)), 1::bigint, 'once it is gone, the next visit is announced');
select is(pg_temp.held(pg_temp.visit((select s1 from fx), 2)), false, 'and no longer held');
select is(pg_temp.held(pg_temp.visit((select s1 from fx), 3)), true, 'the one after still is');
select private.series_tick();
select is(pg_temp.events('appointment.booked', pg_temp.visit((select s1 from fx), 3)), 0::bigint, 'one announced visit ahead at a time');
-- a held visit's own changes start nothing
select pg_temp.as_m();
select appointment_move(pg_temp.visit((select s1 from fx), 4), pg_temp.at((select mon from fx) + 7, '14:00'));
select appointment_cancel(pg_temp.visit((select s1 from fx), 5));
reset role;
select is(pg_temp.events('appointment.changed', pg_temp.visit((select s1 from fx), 4)) + pg_temp.events('appointment.cancelled', pg_temp.visit((select s1 from fx), 5)),
          0::bigint, 'a held visit moved or cancelled emits nothing (no reminder run starts for it)');
select pg_temp.as_m();
select appointment_status_set(pg_temp.visit((select s1 from fx), 6), 'confirmed');
reset role;
select is(pg_temp.events('appointment.booked', pg_temp.visit((select s1 from fx), 6)), 1::bigint, 'the team confirming a held visit announces it');
select is(pg_temp.held(pg_temp.visit((select s1 from fx), 6)), false, 'and it is held no more');
-- 60 days [A]: the monthly series' next visit is announced only once it is that close
select pg_temp.as_m();
select appointment_cancel(pg_temp.visit((select s3 from fx), 1));
reset role;
select private.series_tick();
select is(pg_temp.events('appointment.booked', pg_temp.visit((select s3 from fx), 2)), 1::bigint, 'a monthly visit 4 weeks ahead is announced');
select pg_temp.as_m();
select appointment_cancel(pg_temp.visit((select s3 from fx), 2));
reset role;
update appointments a set starts_at = a.starts_at + interval '40 days', ends_at = a.ends_at + interval '40 days'
where a.id = pg_temp.visit((select s3 from fx), 3);
select private.series_tick();
select is(pg_temp.events('appointment.booked', pg_temp.visit((select s3 from fx), 3)), 0::bigint, 'one more than 60 days ahead waits');
select is((select sum(pg_temp.events('appointment.booked', a.id)) from appointments a where a.series_id = (select s3 from fx)), 2::numeric,
          'and so does every later one (only the first two were announced)');

-- ---------------------------------------------------------------- 5. making more (the tick), and a series that cannot

select pg_temp.as_m();
select appointment_cancel(a.id) from appointments a where a.series_id = (select s2 from fx) and a.series_index in (20, 21, 22);
reset role;
select private.series_tick();
select is((select count(*) from appointments a where a.series_id = (select s2 from fx) and a.status <> 'cancelled' and a.starts_at > now()), 24::bigint,
          'the tick books more to keep 24 ahead');
select is((select made_index from appointment_series s where s.id = (select s2 from fx)), 27, 'places 25 to 27');
select is((select count(*) from appointments a where a.series_id = (select s2 from fx) and a.series_index > 24 and pg_temp.held(a.id)), 3::bigint,
          'held as the others');
-- the person leaves the calendar: the series stops, and says so
delete from calendar_members m where m.calendar_id = (select visit from fx);
select pg_temp.as_m();
select appointment_cancel(pg_temp.visit((select s2 from fx), 26));
reset role;
update appointment_series s set checked_at = null where s.id = (select s2 from fx);
select lives_ok($$select private.series_tick()$$, 'a series that fails does not stop the tick');
select is((select problem from appointment_series s where s.id = (select s2 from fx)), 'BK007', 'the series keeps why it stopped');
select is((select count(*) from health_problems h where h.key = 'series_extend:' || (select s2 from fx) and h.resolved_at is null), 1::bigint,
          'a Health problem opens');
select is((select count(*) from notifications n where n.user_id = '11111111-1111-1111-1111-111111111111' and n.text = 'A repeating booking for Kim Avery stopped adding visits: its person is no longer on its calendar. Add them back to the calendar, or cancel its visits ahead.'),
          1::bigint, 'the client''s owners and admins are told');
update appointment_series s set checked_at = null where s.id = (select s2 from fx);
select private.series_tick();
select is((select count(*) from health_problems h where h.key = 'series_extend:' || (select s2 from fx)), 1::bigint, 'still one problem the next time');
select is((select count(*) from notifications n where n.user_id = '11111111-1111-1111-1111-111111111111' and n.text like 'A repeating booking for Kim Avery stopped%'),
          1::bigint, 'and they are told once');
select is((select count(*) from private.notification_keys k where k.engine_key like 'series:' || (select s2 from fx) || ':%'), 1::bigint,
          'one alert of this series'' stop, however many ticks see it (the other series stopped by it are told of their own)');
select private.health_check();
select is((select count(*) from health_problems h where h.key = 'series_extend:' || (select s2 from fx) and h.resolved_at is null), 1::bigint,
          'the health check''s sweep leaves it open (only the tick clears it)');
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k, availability_schedules s where k.slug = 'visit';
update appointment_series s set checked_at = null where s.id = (select s2 from fx);
select private.series_tick();
select is((select problem from appointment_series s where s.id = (select s2 from fx)), null, 'once it can, it adds visits again and the problem clears');
select is((select count(*) from health_problems h where h.key = 'series_extend:' || (select s2 from fx) and h.resolved_at is null), 0::bigint,
          'and so does the Health problem');

-- ---------------------------------------------------------------- 6. changes: this one, this and the following, all

select pg_temp.as_m();
update fx set s1 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[4],"count":6}', pg_temp.at((select mon from fx) + 3, '09:00')) ->> 'series_id')::bigint;
reset role;
select pg_temp.as_m();
update fx set r1 = appointment_series_change(pg_temp.visit((select s1 from fx), 3), 'following', 'cancel', null, 'Moving away', 'skip', true);
reset role;
select is((select count(*) from appointments a where a.series_id = (select s1 from fx) and a.status = 'cancelled'), 0::bigint, 'a planned cancel changes nothing');
select is(((select r1 from fx) ->> 'count')::int, 4, 'and counts the visits it would cancel');
select set_config('test.alerts', pg_temp.alerts('44444444-4444-4444-4444-444444444444')::text, true);
select pg_temp.as_m();
update fx set r1 = appointment_series_change(pg_temp.visit((select s1 from fx), 3), 'following', 'cancel', null, 'Moving away');
reset role;
select is((select array_agg(a.status || ':' || a.series_index order by a.series_index) from appointments a where a.series_id = (select s1 from fx)),
          array['booked:1', 'booked:2', 'cancelled:3', 'cancelled:4', 'cancelled:5', 'cancelled:6'], 'this and the following: places 3 to 6 cancelled');
select is((select count(*) from appointments a where a.series_id = (select s1 from fx) and a.cancel_reason = 'Moving away'), 4::bigint, 'with the reason');
select is((select row(s.last_index, s.status)::text from appointment_series s where s.id = (select s1 from fx)), row(2, 'ended')::text,
          'the series ends before place 3');
select is(pg_temp.alerts('44444444-4444-4444-4444-444444444444') - current_setting('test.alerts')::bigint, 1::bigint, 'the person hears of the change once');
select is(((select r1 from fx) ->> 'contact_id')::bigint, (select ka from fx), 'the answer names the contact (the server tells them once)');
select pg_temp.as_m();
update fx set r1 = appointment_series_change(pg_temp.visit((select s1 from fx), 2), 'all', 'cancel');
reset role;
select is((select count(*) from appointments a where a.series_id = (select s1 from fx) and a.status = 'cancelled'), 6::bigint, 'all: every visit ahead');
select is((select status from appointment_series s where s.id = (select s1 from fx)), 'cancelled', 'the series is cancelled');
update appointment_series s set checked_at = '2000-01-01' where s.id = (select s1 from fx);
select private.series_tick();
select is((select checked_at from appointment_series s where s.id = (select s1 from fx)), '2000-01-01'::timestamptz, 'the tick leaves a series that is not on alone');
select pg_temp.as_m();
select throws_ok($$select appointment_series_change(pg_temp.visit((select s1 from fx), 1), 'following', 'cancel')$$, 'BK006', null,
                 'a cancelled visit takes no change');
reset role;

-- moves
select pg_temp.as_m();
update fx set s1 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[4]}', pg_temp.at((select mon from fx) + 3, '09:00')) ->> 'series_id')::bigint;
update fx set r1 = appointment_series_change(pg_temp.visit((select s1 from fx), 2), 'following', 'move', pg_temp.at((select mon from fx) + 10, '10:00'));
reset role;
select is((select pg_temp.local(a.starts_at)::text from appointments a where a.id = pg_temp.visit((select s1 from fx), 1)),
          (select ((mon + 3) + time '09:00')::text from fx), 'this and the following, moved an hour later: the first stays');
select is((select count(*) from appointments a where a.series_index >= 2 and a.client_id = (select a from fx)
           and a.series_id = (select x.id from appointment_series x where x.first_index = 2 and x.contact_id = (select ka from fx) and x.status = 'active')
           and pg_temp.local(a.starts_at)::time = '10:00'), 23::bigint, 'the following ones are an hour later, in a new series from place 2');
select is((select row(s.last_index, s.status)::text from appointment_series s where s.id = (select s1 from fx)), row(1, 'ended')::text,
          'the old series ends at place 1');
select is((select shift from appointment_series x where x.first_index = 2 and x.contact_id = (select ka from fx) and x.status = 'active'), interval '01:00:00',
          'the new one keeps the rule and the shift, so the tick books later visits at 10:00');
select is((select count(*) from private.series_holds h where h.series_id = (select s1 from fx)), 0::bigint, 'the holds follow their visits');
-- a whole series a week later: each lands where the next one was (latest first, so never on one that has not moved)
update fx set s1 = (select x.id from appointment_series x where x.first_index = 2 and x.contact_id = (select ka from fx) and x.status = 'active');
select set_config('test.before', (select string_agg(pg_temp.local(a.starts_at)::text, ',' order by a.series_index) from appointments a where a.series_id = (select s1 from fx)), true);
select pg_temp.as_m();
update fx set r1 = appointment_series_change(pg_temp.visit((select s1 from fx), 2), 'all', 'move', pg_temp.at((select mon from fx) + 17, '10:00'));
reset role;
select is((select count(*) from fx, jsonb_array_elements(r1 -> 'visits') v where v ->> 'problem' is not null), 0::bigint,
          'a week later: no visit lands on one that has not moved');
select is((select string_agg((pg_temp.local(a.starts_at) - interval '7 days')::text, ',' order by a.series_index) from appointments a where a.series_id = (select s1 from fx)),
          current_setting('test.before'), 'every visit a week later, same time');
select is((select shift from appointment_series s where s.id = (select s1 from fx)), interval '7 days 01:00:00', 'from its first place: the series shifts in place');
-- a taken time in the way: kept at its old time, or the nearest free time that day
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select a, ka, 'Other', (select starts_at + interval '1 hour' from appointments where id = pg_temp.visit(s1, 4)),
         (select starts_at + interval '2 hours' from appointments where id = pg_temp.visit(s1, 4)), visit, '44444444-4444-4444-4444-444444444444' from fx;
select set_config('test.v4', (select starts_at::text from appointments where id = pg_temp.visit((select s1 from fx), 4)), true);
select set_config('test.v4id', pg_temp.visit((select s1 from fx), 4)::text, true);
select pg_temp.as_m();
update fx set r1 = appointment_series_change(pg_temp.visit((select s1 from fx), 3), 'following', 'move',
                                             (select starts_at + interval '1 hour' from appointments where id = pg_temp.visit((select s1 from fx), 3)));
reset role;
select is((select v ->> 'problem' from fx, jsonb_array_elements(r1 -> 'visits') v where (v ->> 'index')::int = 4), 'TAKEN', 'the plan says which is taken');
select is((select starts_at::text from appointments where id = current_setting('test.v4id')::bigint), current_setting('test.v4'), 'skip: that one stays at its old time');
select is(((select r1 from fx) ->> 'count')::int, (select count(*)::int - 1 from fx, jsonb_array_elements(r1 -> 'visits')), 'and is not counted as moved');
-- nearest, on a fresh series (the other appointment again in the way)
select pg_temp.as_m();
update fx set s1 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[2],"count":3}', pg_temp.at((select mon from fx) + 22, '09:00')) ->> 'series_id')::bigint;
reset role;
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select a, ka, 'Other', pg_temp.at(mon + 29, '11:00'), pg_temp.at(mon + 29, '12:00'), visit, '44444444-4444-4444-4444-444444444444' from fx;
select pg_temp.as_m();
update fx set r1 = appointment_series_change(pg_temp.visit((select s1 from fx), 1), 'all', 'move', pg_temp.at((select mon from fx) + 22, '11:00'), null, 'nearest');
reset role;
select is((select pg_temp.local(starts_at)::time from appointments where id = pg_temp.visit((select s1 from fx), 2)), '10:00'::time,
          'nearest: the visit whose new time is taken goes to the closest free time that day');
select is((select array_agg(pg_temp.local(starts_at)::time order by series_index) from appointments where series_id = (select s1 from fx)),
          array['11:00', '10:00', '11:00']::time[], 'the others land on the new time');
-- one repeating visit moves to any time its person is free, past the calendar's booking window too [A]; never onto a taken time
update calendars set max_days_ahead = 7 where slug = 'visit';
select pg_temp.as_m();
select lives_ok($$select appointment_series_change(pg_temp.visit((select s1 from fx), 2), 'one', 'move', pg_temp.at((select mon from fx) + 29, '14:00'))$$,
                'one repeating visit moves past the booking window');
select throws_ok($$select appointment_series_change(pg_temp.visit((select s1 from fx), 2), 'one', 'move', pg_temp.at((select mon from fx) + 29, '11:00'))$$,
                 'BK001', null, 'never onto a taken time');
reset role;
update calendars set max_days_ahead = 365 where slug = 'visit';
select is((select pg_temp.local(starts_at)::time from appointments where id = pg_temp.visit((select s1 from fx), 2)), '14:00'::time, 'it moved alone');
-- one visit
select pg_temp.as_m();
update fx set r1 = appointment_series_change(pg_temp.visit((select s1 from fx), 3), 'one', 'cancel', null, 'Away that week');
reset role;
select is((select status from appointments where id = pg_temp.visit((select s1 from fx), 3)), 'cancelled', 'this visit only: cancelled');
select is((select status from appointments where id = pg_temp.visit((select s1 from fx), 2)), 'booked', 'the others stay');
select is((select status from appointment_series where id = (select s1 from fx)), 'ended', 'and the series is as it was (all made)');
select pg_temp.as_m();
select throws_ok($$select appointment_series_change(a.id, 'following', 'cancel') from appointments a where a.title = 'Other' limit 1$$, 'BK035', null,
                 'an appointment that does not repeat takes only "this one"');
select throws_ok($$select appointment_series_change(pg_temp.visit((select s1 from fx), 2), 'some', 'cancel')$$, '22023', null, 'which visits: one, following or all');
select throws_ok($$select appointment_series_change(pg_temp.visit((select s1 from fx), 2), 'all', 'move')$$, 'BK001', null, 'a move needs its time');
reset role;

-- half an hour later: each visit's new time overlaps its own old one, which never counts as taken
select pg_temp.as_m();
update fx set s1 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[3],"count":2}', pg_temp.at((select mon from fx) + 51, '09:00')) ->> 'series_id')::bigint;
update fx set r1 = appointment_series_change(pg_temp.visit((select s1 from fx), 1), 'all', 'move', pg_temp.at((select mon from fx) + 51, '09:30'));
reset role;
select is((select array_agg(pg_temp.local(starts_at)::time order by series_index) from appointments where series_id = (select s1 from fx)),
          array['09:30', '09:30']::time[], 'a visit moved within its own time is not taken by itself');

-- ---------------------------------------------------------------- 7. the panel's "Repeats every..."

select pg_temp.as_m();
select set_config('test.one', appointment_book((select visit from fx), pg_temp.at((select mon from fx) + 35, '09:00'), (select ka from fx))::text, true);
update fx set r1 = appointment_series_start(current_setting('test.one')::bigint, '{"freq":"daily","every":1,"count":5}', 'skip', true);
reset role;
select is((select series_id from appointments where id = current_setting('test.one')::bigint), null, 'a planned repeat leaves the visit single');
select is((select jsonb_agg(v ->> 'problem' order by (v ->> 'index')::int) from fx, jsonb_array_elements(r1 -> 'visits') v),
          '[null, null, null, null]'::jsonb, 'and plans Tuesday to Friday');
select pg_temp.as_m();
update fx set r1 = appointment_series_start(current_setting('test.one')::bigint, '{"freq":"daily","every":1,"count":5}', 'skip');
reset role;
select is((select series_index from appointments where id = current_setting('test.one')::bigint), 1, 'the visit becomes place 1');
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select a, ka, 'Earlier', now() - interval '2 hours', now() - interval '1 hour', visit, '44444444-4444-4444-4444-444444444444' from fx;
select pg_temp.as_m();
select throws_ok($$select appointment_series_start((select id from appointments where title = 'Earlier'), '{"freq":"daily","every":1,"count":3}', 'skip')$$,
                 'BK020', null, 'a visit that has started never starts a series');
select throws_ok($$select appointment_series_change(current_setting('test.one')::bigint, 'one', 'move', now() - interval '1 day')$$, 'BK020', null,
                 'one repeating visit never moves into the past');
-- R5d-3: 12 hours back (was a day), so the next visit lands ahead of now whatever the clock changes did (a day back put it on now itself,
-- in the past, except in the 24 hours after an autumn change, when the test was written)
update fx set r1 = appointment_series_change(current_setting('test.one')::bigint, 'all', 'move', now() - interval '12 hours');
reset role;
select is((select count(*)::int from fx, jsonb_array_elements(r1 -> 'visits') v where v ->> 'problem' = 'PAST'), 1,
          'nor does a series: the visit whose new time has passed stays where it was');
select is((select count(*) from appointments where series_id = ((select r1 from fx) ->> 'series_id')::bigint), 5::bigint, 'and four more follow');

-- ---------------------------------------------------------------- 8. the booking page

update clients set booking_slug = 'a' where name = 'A';
set local role service_role;
select is(booking_page_view('a', 'visit') -> 'repeat', 'false'::jsonb, 'the page offers no repeat while the calendar''s switch is off [A]');
select throws_ok($$select booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 42, '09:00'),
                                            '{"name": "Pat Lee", "phone": "+13125550111", "email": "pat@example.test"}', 'America/Chicago', '{}', null, null,
                                            '{"freq": "weekly", "every": 1, "count": 3}')$$, 'BK036', null, 'and books no repeat');
reset role;
update calendars set repeat_booking = true where slug in ('visit', 'paid');
set local role service_role;
select is(booking_page_view('a', 'visit') -> 'repeat', 'true'::jsonb, 'switched on, it offers it');
select is(booking_page_view('a', 'paid') -> 'repeat', 'false'::jsonb, 'never for a service with a deposit');
select throws_ok($$select booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 42, '09:00'),
                                            '{"name": "Pat Lee", "phone": "+13125550111", "email": "pat@example.test"}', 'America/Chicago', '{}', null, null,
                                            '{"freq": "weekly", "every": 1, "count": 13}')$$, 'BK032', null, 'at most 12 visits [A]');
select throws_ok($$select booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 42, '09:00'),
                                            '{"name": "Pat Lee", "phone": "+13125550111", "email": "pat@example.test"}', 'America/Chicago', '{}', null, null,
                                            '{"freq": "weekly", "every": 1}')$$, 'BK032', null, 'never open-ended');
select throws_ok($$select booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 42, '09:00'),
                                            '{"name": "Pat Lee", "phone": "+13125550111", "email": "pat@example.test"}', 'America/Chicago', '{}', null, null,
                                            '{"freq": "weekly", "every": 1, "count": 3, "until": "2027-12-01"}')$$, 'BK032', null, 'a count, never a last day');
select throws_ok($$select booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 42, '09:00'),
                                            '{"name": "Pat Lee", "phone": "+13125550111", "email": "pat@example.test"}', 'America/Chicago', '{}', null, null,
                                            '{"freq": "daily", "every": 1, "count": 3}')$$, 'BK032', null, 'weekly or monthly only');
update fx set r1 = booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 42, '09:00'),
                                     '{"name": "Pat Lee", "phone": "+13125550111", "email": "pat@example.test"}', 'America/Chicago', '{}', null, null,
                                     '{"freq": "weekly", "every": 2, "count": 3, "weekdays": [0]}');
reset role;
select is((select array_agg(pg_temp.local(a.starts_at)::text || ' ' || a.booked_via order by a.series_index) from appointments a
           where a.series_id = (select series_id from appointments where id = ((select r1 from fx) ->> 'appointment_id')::bigint)),
          (select array_agg(((mon + d) + time '09:00')::text || ' booking_page' order by d) from fx, unnest(array[42, 56, 70]) d),
          'the booker''s every 2 weeks, 3 visits: on the first visit''s weekday, booked by the page');
select is(jsonb_array_length((select r1 from fx) -> 'series' -> 'visits'), 2, 'the answer lists the visits after the first');
select is((select row(s.booked_via, s.taken, s.max_count)::text from appointment_series s
           where s.id = (select series_id from appointments where id = ((select r1 from fx) ->> 'appointment_id')::bigint)),
          row('booking_page', 'skip', 3)::text, 'the page''s series: taken visits left out [A]');
-- Confirm new bookers: a new booker's series waits for the first visit's confirmation
update calendars set confirm_new_bookers = true where slug = 'visit';
set local role service_role;
update fx set r1 = booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 43, '09:00'),
                                     '{"name": "Ann New", "phone": "+13125550133", "email": "ann@example.test"}', 'America/Chicago', '{}',
                                     sha256('confirm-ann'::bytea), null, '{"freq": "weekly", "every": 1, "count": 3}');
reset role;
update fx set s1 = (select series_id from appointments where id = ((select r1 from fx) ->> 'appointment_id')::bigint);
select private.series_tick();
select is((select count(*) from appointments a where a.series_id = (select s1 from fx) and pg_temp.held(a.id)), 2::bigint,
          'nothing is announced while its first visit waits for the booker''s confirmation');
-- fix 1 (I3): a change says the booker has not confirmed, so no message goes; the board reads which series wait
select pg_temp.as_m();
select is((appointment_series_change((select a.id from appointments a where a.series_id = (select s1 from fx) and a.series_index = 2), 'all', 'cancel',
                                     null, null, 'skip', true) ->> 'held')::boolean, true,
          'fix 1 (I3): a change of a series held by Confirm new bookers says so, from a later visit too (the server tells nobody)');
select is((select array_agg(x) from appointment_series_held(array[(select s1 from fx), (select s2 from fx)]) x), array[(select s1 from fx)],
          'fix 1 (I3): the board reads which series wait for the booker (no Tell box)');
reset role;
-- merge gate (K3): the first visit has begun, still unconfirmed and not yet lapsed: the visits ahead still wait
update appointments set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = ((select r1 from fx) ->> 'appointment_id')::bigint;
select private.series_tick();
select is((select count(*) from appointments a where a.series_id = (select s1 from fx) and a.status = 'booked' and pg_temp.held(a.id)), 2::bigint,
          'merge gate (K3): a first visit under way, unconfirmed, still holds the visits ahead (none announced, none cancelled)');
-- fix 1 (I8 b): the first visit passes unconfirmed: the visits ahead are cancelled, the booker is told nothing, the team once
update appointments set starts_at = now() - interval '14 hours', ends_at = now() - interval '13 hours' where id = ((select r1 from fx) ->> 'appointment_id')::bigint;
select private.series_tick();
select is((select array_agg(a.status order by a.series_index) from appointments a where a.series_id = (select s1 from fx)),
          array['booked', 'cancelled', 'cancelled'], 'fix 1 (I8): a first visit over by more than 12 hours, unconfirmed, cancels the visits ahead');
select is((select array_agg(distinct a.cancel_reason) from appointments a where a.series_id = (select s1 from fx) and a.status = 'cancelled'),
          array['The booker did not confirm the booking.'], 'fix 2 (RI1): the reason says the booker did not confirm');
select is((select status from appointment_series where id = (select s1 from fx)), 'cancelled', 'and the series');
select is((select count(*) from messages m where m.contact_id = (select contact_id from appointment_series where id = (select s1 from fx)))
          + (select count(*) from private.automation_events e join appointments a on a.id = e.subject_id and e.subject_type = 'appointment'
             where a.series_id = (select s1 from fx) and e.kind = 'appointment.cancelled'), 0::bigint, 'the booker is told nothing');
select private.series_tick();
select is((select count(*) from notifications n where n.user_id = '11111111-1111-1111-1111-111111111111'
           and n.text = 'Ann New did not confirm their repeating booking, so its 2 visits ahead were cancelled.'), 1::bigint, 'the team is told once');
-- fix 1 (I8 a): the team cancels the held first visit of another new booker's series: the rest goes too, the team is told nothing more
set local role service_role;
update fx set r1 = booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 44, '15:00'),
                                     '{"name": "Bea New", "phone": "+13125550134", "email": "bea@example.test"}', 'America/Chicago', '{}',
                                     sha256('confirm-bea'::bytea), null, '{"freq": "weekly", "every": 1, "count": 3}');
reset role;
update fx set s1 = (select series_id from appointments where id = ((select r1 from fx) ->> 'appointment_id')::bigint);
select pg_temp.as_m();
select appointment_series_change(((select r1 from fx) ->> 'appointment_id')::bigint, 'one', 'cancel');
reset role;
select private.series_tick();
select is((select array_agg(a.status order by a.series_index) from appointments a where a.series_id = (select s1 from fx)),
          array['cancelled', 'cancelled', 'cancelled'], 'fix 1 (I8): the team''s cancel of the held first visit takes the visits ahead with it');
select is((select array_agg(distinct a.cancel_reason) from appointments a where a.series_id = (select s1 from fx) and a.series_index > 1),
          array['The team cancelled the first visit, which the booker had not confirmed.'], 'fix 2 (RI1): the reason says the team cancelled the first visit');
select is((select count(*) from notifications n where n.text like 'Bea New did not confirm%'), 0::bigint, 'with no alert (the team did it)');

-- ---------------------------------------------------------------- 9. who reads and writes

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select ok((select count(*) from appointment_series) > 0, 'staff on A read A''s series');
select throws_ok($$insert into appointment_series (client_id, contact_id, title, minutes, timezone, anchor_local, freq, every)
                   select a, ka, 'X', 60, 'UTC', now()::timestamp, 'daily', 1 from fx$$, '42501', null, 'members never write a series directly');
select throws_ok($$update appointment_series set every = 2$$, '42501', null, 'nor change one');
select throws_ok($$update appointments set series_id = null$$, '42501', null, 'nor a visit''s series');
reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from appointment_series), 0::bigint, 'another agency''s owner reads none');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from appointment_series), 0::bigint, 'without MFA, none');
reset role;
select ok(not has_table_privilege('anon', 'public.appointment_series', 'select'), 'anon reads nothing');
select ok(has_function_privilege('authenticated', 'public.appointment_series_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, bigint, text, boolean, jsonb, text, boolean)', 'execute')
          and has_function_privilege('authenticated', 'public.appointment_series_start(bigint, jsonb, text, boolean)', 'execute')
          and has_function_privilege('authenticated', 'public.appointment_series_change(bigint, text, text, timestamptz, text, text, boolean)', 'execute'),
          'members run the three series functions');
select ok(not has_function_privilege('anon', 'public.appointment_series_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, bigint, text, boolean, jsonb, text, boolean)', 'execute')
          and not has_function_privilege('anon', 'public.appointment_series_change(bigint, text, text, timestamptz, text, text, boolean)', 'execute')
          and not has_function_privilege('anon', 'public.appointment_series_start(bigint, jsonb, text, boolean)', 'execute'), 'anon none');
select ok(not has_function_privilege('authenticated', 'private.series_tick()', 'execute')
          and not has_function_privilege('service_role', 'private.series_tick()', 'execute')
          and not has_function_privilege('authenticated', 'private.series_make(public.appointment_series)', 'execute')
          and not has_function_privilege('authenticated', 'private.series_start(public.appointments, jsonb, text)', 'execute'),
          'the private ones run only inside the definers and the job');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
           and p.proname in ('appointment_series_book', 'appointment_series_start', 'appointment_series_change', 'series_tick', 'series_make', 'series_start',
                             'series_rule', 'series_local_at', 'series_slot_problem', 'series_nearest', 'booking_page_book',
                             'series_busy_read', 'series_confirm_held', 'appointment_series_held', 'booking_page_full')
           and not coalesce(p.proconfig @> array['search_path=""'], false)), 0::bigint, 'each with search_path ''''');
select is((select count(*) from pg_proc p where p.proname = 'booking_page_book'), 1::bigint, 'booking_page_book has one signature (no overload)');
select ok(has_function_privilege('authenticated', 'public.appointment_series_held(bigint[])', 'execute')
          and not has_function_privilege('anon', 'public.appointment_series_held(bigint[])', 'execute')
          and not has_function_privilege('service_role', 'public.appointment_series_held(bigint[])', 'execute'),
          'fix 2 (Rm5): members read which series wait; anon and the service role do not');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from appointment_series_held(array(select id from public.appointment_series))), 0::bigint,
          'fix 2 (Rm5): another agency''s owner learns nothing of A''s series');
reset role;
select is((select schedule || ' ' || command from cron.job where jobname = 'appointment-series'), '*/15 * * * * select private.series_tick()',
          'pg_cron runs the tick every 15 minutes [A]');
select ok(not exists (select 1 from pg_policies p where p.tablename = 'appointment_series' and p.cmd <> 'SELECT'), 'its only policy reads');

-- ---------------------------------------------------------------- 10. fix round 1 (EN521)

-- I1: the announced visit moved past the next one: the next one is announced
select pg_temp.as_m();
update fx set s1 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[3],"count":4}', pg_temp.at((select mon from fx) + 30, '16:00')) ->> 'series_id')::bigint;
select appointment_series_change(pg_temp.visit((select s1 from fx), 1), 'one', 'move', pg_temp.at((select mon from fx) + 38, '16:00'));
reset role;
select private.series_tick();
select is(pg_temp.events('appointment.booked', pg_temp.visit((select s1 from fx), 2)), 1::bigint,
          'I1: the next visit is announced once no announced visit is ahead of it (the first moved past it)');
-- M12: the tick clears the hold of a visit cancelled before it was announced
select pg_temp.as_m();
select appointment_cancel(pg_temp.visit((select s1 from fx), 4));
reset role;
select private.series_tick();
select is(pg_temp.held(pg_temp.visit((select s1 from fx), 4)), false, 'M12: a cancelled visit''s hold is cleared');

-- M1: a series made from a later visit waits while the old series' announced visit is ahead of it
select pg_temp.as_m();
update fx set s3 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[5],"count":4}', pg_temp.at((select mon from fx) + 4, '16:00')) ->> 'series_id')::bigint;
select set_config('test.m1', pg_temp.visit((select s3 from fx), 2)::text, true);
select appointment_series_change(pg_temp.visit((select s3 from fx), 2), 'following', 'move', pg_temp.at((select mon from fx) + 11, '15:00'));
reset role;
select private.series_tick();
select is(pg_temp.events('appointment.booked', current_setting('test.m1')::bigint), 0::bigint,
          'M1: the new series'' first visit waits while the old series'' announced visit is ahead of it');
select pg_temp.as_m();
select appointment_cancel(pg_temp.visit((select s3 from fx), 1));
reset role;
select private.series_tick();
select is(pg_temp.events('appointment.booked', current_setting('test.m1')::bigint), 1::bigint, 'and is announced once it is gone');

-- I2: a stopped series the owner then cancels closes its Health problem
select pg_temp.as_m();
update fx set s4 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1]}', pg_temp.at((select mon from fx) + 7, '16:00')) ->> 'series_id')::bigint;
select appointment_cancel(pg_temp.visit((select s4 from fx), 3));
reset role;
delete from calendar_members m where m.calendar_id = (select visit from fx);
update appointment_series s set checked_at = null where s.id = (select s4 from fx);
select private.series_tick();
select is((select count(*) from health_problems h where h.key = 'series_extend:' || (select s4 from fx) and h.resolved_at is null), 1::bigint,
          'I2: a stopped series has its Health problem');
select pg_temp.as_m();
select appointment_series_change(pg_temp.visit((select s4 from fx), 1), 'all', 'cancel');
reset role;
select private.series_tick();
select is((select count(*) from health_problems h where h.key = 'series_extend:' || (select s4 from fx) and h.resolved_at is null), 0::bigint,
          'I2: cancelled by the owner, its Health problem closes');
select is((select problem from appointment_series where id = (select s4 from fx)), null, 'and the series says no problem any more');
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k, availability_schedules s where k.slug = 'visit';
update appointment_series s set checked_at = null where s.status = 'active';
select private.series_tick();

-- I6: a deadlock (or a serialization failure, a lock or statement timeout) is tried again next tick: no problem, no Health, no alert
create function public.r5d2_boom() returns trigger language plpgsql as $$ begin raise exception 'a deadlock' using errcode = '40P01'; end $$;
select pg_temp.as_m();
select appointment_cancel(a.id) from appointments a where a.series_id = (select s2 from fx) and a.status = 'booked' and a.series_index in (10, 11);
reset role;
create trigger r5d2_boom before insert on appointments for each row when (new.series_id is not null) execute function public.r5d2_boom();
update appointment_series s set checked_at = null where s.id = (select s2 from fx);
select private.series_tick();
select is((select row(s.problem, s.checked_at is not null)::text from appointment_series s where s.id = (select s2 from fx)), row(null::text, true)::text,
          'I6: a deadlock leaves no problem; the series is tried again next tick');
select is((select count(*) from health_problems h where h.key = 'series_extend:' || (select s2 from fx) and h.resolved_at is null)
          + (select count(*) from private.notification_keys k where k.engine_key like 'series:' || (select s2 from fx) || ':40P01%'), 0::bigint,
          'I6: no Health problem and no alert');
drop trigger r5d2_boom on appointments;
drop function public.r5d2_boom();

-- ---------------------------------------------------------------- fix round 2 (EN522)
-- U: another person of A with an empty week (Monday to Friday 9 to 5) and her own calendar, with Confirm new bookers and repeating on
insert into auth.users (id) values ('55555555-5555-5555-5555-555555555555');
insert into agency_members (agency_id, user_id, role) select id, '55555555-5555-5555-5555-555555555555', 'staff' from agencies where name = 'agency-1';
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'A';
insert into availability_schedules (client_id, owner_user_id, name, timezone) select a, '55555555-5555-5555-5555-555555555555', 'U', 'America/Chicago' from fx;
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d where s.name = 'U';
insert into calendars (client_id, name, slug, type, owner_user_id, service_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead,
                       confirm_new_bookers, repeat_booking)
  select a, v.n, v.s, 'personal', '55555555-5555-5555-5555-555555555555', null, 60, 60, 0, 365, true, true from fx, (values ('U', 'u'), ('Gone', 'gone')) v (n, s);
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, '55555555-5555-5555-5555-555555555555', s.id from calendars k, availability_schedules s where k.slug in ('u', 'gone') and s.name = 'U';
create function pg_temp.page(p_name text, p_phone text, p_day int, p_time time) returns bigint language sql as $$
  select (booking_page_book((select id from calendars where slug = 'u'), pg_temp.at((select mon from fx) + p_day, p_time),
                            jsonb_build_object('name', p_name, 'phone', p_phone, 'email', lower(split_part(p_name, ' ', 1)) || '@example.test'),
                            'America/Chicago', '{}', sha256(convert_to('confirm-' || p_name, 'UTF8')), null,
                            '{"freq": "weekly", "every": 1, "count": 3}') ->> 'appointment_id')::bigint
$$;
create function pg_temp.line(p_first bigint) returns text[] language sql as $$
  select array_agg(a.status order by a.series_index) from appointments a where a.series_id = (select series_id from appointments where id = p_first)
$$;
set local role service_role;
select set_config('test.eve', pg_temp.page('Eve New', '+13125550161', 3, '09:00')::text, true);
select set_config('test.fay', pg_temp.page('Fay New', '+13125550162', 4, '09:00')::text, true);
select set_config('test.gus', pg_temp.page('Gus New', '+13125550163', 9, '10:00')::text, true);
select set_config('test.hal', pg_temp.page('Hal New', '+13125550164', 8, '09:00')::text, true);
reset role;
-- RI1: started but not over, then over by less than 12 hours: nothing is cancelled
update appointments set starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' where id = current_setting('test.eve')::bigint;
select private.series_tick();
select is(pg_temp.line(current_setting('test.eve')::bigint), array['booked', 'booked', 'booked'], 'fix 2 (RI1): a first visit under way cancels nothing');
update appointments set starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' where id = current_setting('test.eve')::bigint;
select private.series_tick();
select is(pg_temp.line(current_setting('test.eve')::bigint), array['booked', 'booked', 'booked'], 'fix 2 (RI1): nor one over by less than 12 hours [A]');
-- RI1: a first visit marked Completed is the booker's confirmation: the line goes on, and its next visit is announced
update appointments set starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours', status = 'completed' where id = current_setting('test.fay')::bigint;
select private.series_tick();
select is(pg_temp.line(current_setting('test.fay')::bigint), array['completed', 'booked', 'booked'], 'fix 2 (RI1): Completed keeps the visits ahead');
select is(pg_temp.events('appointment.booked', (select a.id from appointments a where a.series_id = (select series_id from appointments where id = current_setting('test.fay')::bigint) and a.series_index = 2)),
          1::bigint, 'and announces the next one');
select is((select count(*) from private.booking_confirms f where f.appointment_id = current_setting('test.fay')::bigint and f.held), 0::bigint, 'its wait is over');
select is(pg_temp.events('appointment.booked', current_setting('test.fay')::bigint), 0::bigint, 'with no confirmation for the visit that is over');
-- RI1: a No-show is a lapse: the visits ahead are cancelled and the team is told once
update appointments set status = 'no_show' where id = current_setting('test.gus')::bigint;
select private.series_tick();
select private.series_tick();
select is(pg_temp.line(current_setting('test.gus')::bigint), array['no_show', 'cancelled', 'cancelled'], 'fix 2 (RI1): a No-show cancels the visits ahead');
select is((select count(*) from notifications n where n.text = 'Gus New did not confirm their repeating booking, so its 2 visits ahead were cancelled.'), 1::bigint,
          'and tells the team once');
-- RI1: a later visit the team confirmed confirms the line: nothing is cancelled, and the waiting first visit is announced
select pg_temp.as_m();
select appointment_status_set((select a.id from appointments a where a.series_id = (select series_id from appointments where id = current_setting('test.hal')::bigint) and a.series_index = 2), 'confirmed');
reset role;
select private.series_tick();
select is(pg_temp.line(current_setting('test.hal')::bigint), array['booked', 'confirmed', 'booked'], 'fix 2 (RI1): a visit the team confirmed keeps the line');
select is(pg_temp.events('appointment.booked', current_setting('test.hal')::bigint), 1::bigint, 'and its first visit, ahead, is announced now');
-- Rm7: a lapse cancels only the line's held visits: one the team cancelled and booked again (no longer held) stays
set local role service_role;
select set_config('test.ivy', pg_temp.page('Ivy New', '+13125550165', 28, '13:00')::text, true);
reset role;
select set_config('test.ivy2', (select a.id from appointments a where a.series_id = (select series_id from appointments where id = current_setting('test.ivy')::bigint)
                                and a.series_index = 2)::text, true);
select pg_temp.as_m();
select appointment_cancel(current_setting('test.ivy2')::bigint);
reset role;
select private.series_tick(); -- its hold goes (M12)
select pg_temp.as_m();
select appointment_status_set(current_setting('test.ivy2')::bigint, 'booked');
reset role;
update appointments set starts_at = now() - interval '14 hours', ends_at = now() - interval '13 hours' where id = current_setting('test.ivy')::bigint;
select private.series_tick();
select is(pg_temp.line(current_setting('test.ivy')::bigint), array['booked', 'booked', 'cancelled'],
          'fix 2 (Rm7): a lapse cancels only the held visits; one the team booked again stays');
-- Rm1: a line split from a later visit while the old series still holds one: one announcement at a time
select pg_temp.as_m();
update fx set s4 = (appointment_series_book((select id from calendars where slug = 'u'), pg_temp.at((select mon from fx) + 2, '11:00'), (select ka from fx), null, null,
                                            '55555555-5555-5555-5555-555555555555', null, null, null, false, '{"freq":"weekly","every":1,"weekdays":[3],"count":6}', 'skip')
                    ->> 'series_id')::bigint;
select set_config('test.rm1', pg_temp.visit((select s4 from fx), 3)::text, true);
select appointment_series_change(pg_temp.visit((select s4 from fx), 3), 'following', 'move', pg_temp.at((select mon from fx) + 16, '12:00'));
select appointment_cancel(pg_temp.visit((select s4 from fx), 1));
reset role;
select private.series_tick();
select is(array[pg_temp.events('appointment.booked', pg_temp.visit((select s4 from fx), 2)), pg_temp.events('appointment.booked', current_setting('test.rm1')::bigint)],
          array[1, 0]::bigint[], 'fix 2 (Rm1): the old series'' next visit is announced, the split line''s waits');
-- Rm5: a series whose calendar was removed stops with BK002 and says what can be done
select pg_temp.as_m();
update fx set s4 = (appointment_series_book((select id from calendars where slug = 'gone'), pg_temp.at((select mon from fx) + 3, '14:00'), (select ka from fx), null, null,
                                            '55555555-5555-5555-5555-555555555555', null, null, null, false, '{"freq":"weekly","every":1,"weekdays":[4]}', 'skip')
                    ->> 'series_id')::bigint;
select appointment_cancel(pg_temp.visit((select s4 from fx), 5));
reset role;
delete from calendars where slug = 'gone';
update appointment_series s set checked_at = null where s.id = (select s4 from fx);
select private.series_tick();
select is((select problem from appointment_series where id = (select s4 from fx)), 'BK002', 'fix 2 (Rm5): a removed calendar stops the series (BK002)');
select is((select count(*) from notifications n where n.user_id = '11111111-1111-1111-1111-111111111111'
           and n.text = 'A repeating booking for Kim Avery stopped adding visits: its calendar was removed. Cancel its visits ahead and book again on another calendar.'),
          1::bigint, 'and the team reads what can be done');

-- I7: visits past the time Google Calendar is read are marked (the plan says they were checked against the calendar only)
update calendars set max_days_ahead = 30 where client_id = (select a from fx);
select pg_temp.as_m();
update fx set r1 = pg_temp.book('{"freq":"weekly","every":1,"weekdays":[4],"count":8}', pg_temp.at((select mon from fx) + 3, '16:00'), 'skip', true);
reset role;
select is((select count(*) from fx, jsonb_array_elements(r1 -> 'visits') v where (v ->> 'beyond')::boolean),
          (select count(*) from fx, generate_series(1, 7) k where pg_temp.at(mon + 3 + 7 * k, '16:00') >= now() + interval '31 days'),
          'I7: the plan marks each visit past the 31 days Google Calendar is read');
update calendars set max_days_ahead = 365 where client_id = (select a from fx);

-- I5: a series a member makes is staff's, whatever its first visit
set local role service_role;
select set_config('test.cy', booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 45, '13:00'),
                                               '{"name": "Cy Page", "phone": "+13125550155", "email": "cy@example.test"}', 'America/Chicago', '{}', null) ->> 'appointment_id', true);
reset role;
select pg_temp.as_m();
select appointment_series_start(current_setting('test.cy')::bigint, '{"freq":"weekly","every":1,"weekdays":[4],"count":3}', 'skip');
reset role;
select is((select array_agg(a.booked_via order by a.series_index) from appointments a
           where a.series_id = (select series_id from appointments where id = current_setting('test.cy')::bigint)),
          array['booking_page', 'staff', 'staff'], 'I5: the visits a member adds to a page booking are the staff''s');
-- M8: on a day at the person's cap, a visit moves within its own day (it does not count against itself)
select pg_temp.as_m();
update fx set s1 = (pg_temp.book('{"freq":"weekly","every":1,"weekdays":[1],"count":2}', pg_temp.at((select mon from fx) + 21, '11:00')) ->> 'series_id')::bigint;
reset role;
update calendar_members set daily_max = 1 where calendar_id = (select visit from fx);
select pg_temp.as_m();
select lives_ok($$select appointment_series_change(pg_temp.visit((select s1 from fx), 1), 'one', 'move', pg_temp.at((select mon from fx) + 21, '12:00'))$$,
                'M8: a visit moves within a day at its person''s cap');
reset role;
update calendar_members set daily_max = null where calendar_id = (select visit from fx);
-- M3: the page's cadences only
set local role service_role;
select throws_ok($$select booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 46, '13:00'),
                                            '{"name": "Dee Page", "phone": "+13125550156", "email": "dee@example.test"}', 'America/Chicago', '{}', null, null,
                                            '{"freq": "weekly", "every": 3, "count": 3}')$$, 'BK032', null, 'M3: every 3 weeks is not one of the page''s');
select throws_ok($$select booking_page_book((select visit from fx), pg_temp.at((select mon from fx) + 46, '13:00'),
                                            '{"name": "Dee Page", "phone": "+13125550156", "email": "dee@example.test"}', 'America/Chicago', '{}', null, null,
                                            '{"freq": "monthly", "every": 2, "count": 3}')$$, 'BK032', null, 'nor every 2 months');
reset role;
-- I5: a page series counts once toward the page's 50 bookings a day
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, booked_via)
  select a, ka, 'Page', now() + interval '400 days' + g * interval '2 hours', now() + interval '400 days' + g * interval '2 hours' + interval '1 hour', visit, 'booking_page'
  from fx, generate_series(1, 49 - (select count(*)::int from appointments x where x.calendar_id = (select visit from fx) and x.booked_via = 'booking_page'
                                     and x.created_at > now() - interval '1 day' and coalesce(x.series_index, 1) = 1)) g;
select is(private.booking_page_full((select k from calendars k where k.id = (select visit from fx))), false,
          'I5: 49 bookings today, each page series counted once: the page still books');
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, booked_via)
  select a, ka, 'Page', now() + interval '420 days', now() + interval '420 days 1 hour', visit, 'booking_page' from fx;
select is(private.booking_page_full((select k from calendars k where k.id = (select visit from fx))), true, 'the 50th closes it for the day');

select * from finish();
rollback;
