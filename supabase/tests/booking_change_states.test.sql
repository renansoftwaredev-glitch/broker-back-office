begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

-- Self-contained, as booking_after.test.sql: the fixtures are the only tenant data; the rollback at the end puts the rest back.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task C200 (EN408): booking_change_states, what a message's change links may do for an appointment now, by the change pages' own rule.
-- Fixtures (superuser; rolled back): M = owner of agency 1; client A (Chicago) with calendars cal (both switches on, 24 hours), off (both
-- off), one (cancel only) and gone (both on, turned off); client C (agency 2). Appointments of A, booked with M unless said: open (cal,
-- 7 days ahead), nocal (no calendar), off, one, gone, late (cal, 2 hours ahead), cancelled (cal, cancelled).
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'm@a.test'), ('33333333-3333-3333-3333-333333333333', 'o@c.test');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '33333333-3333-3333-3333-333333333333')) v (n, u) on v.n = a.name;
insert into clients (agency_id, name, timezone)
  select a.id, v.c, 'America/Chicago' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, 'Pat', 'pat@example.test' from clients where name in ('A', 'C');
set local engine.bulk = off;
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select id, '11111111-1111-1111-1111-111111111111', 'sm', 'America/Chicago' from clients where name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '00:00', '24:00' from availability_schedules s, generate_series(0, 6) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, allow_cancel, allow_reschedule)
  select c.id, v.s, v.s, 'personal', '11111111-1111-1111-1111-111111111111', 60, 60, 0, 365, v.ac, v.ar
  from clients c, (values ('cal', true, true), ('off', false, false), ('one', true, false), ('gone', true, true)) v (s, ac, ar)
  where c.name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k join availability_schedules s on s.client_id = k.client_id;
set local engine.bulk = on;
insert into appointments (client_id, contact_id, calendar_id, assigned_user_id, title, starts_at, ends_at, status)
  select c.id, k.id, (select id from calendars where slug = v.cal), '11111111-1111-1111-1111-111111111111', v.t, now() + v.ahead, now() + v.ahead + interval '1 hour', v.st
  from clients c join contacts k on k.client_id = c.id,
  (values ('open', 'cal', interval '7 days', 'booked'), ('nocal', null, interval '7 days', 'booked'), ('off', 'off', interval '7 days', 'booked'),
          ('one', 'one', interval '7 days', 'confirmed'), ('gone', 'gone', interval '7 days', 'booked'), ('late', 'cal', interval '2 hours', 'booked'),
          ('cancelled', 'cal', interval '7 days', 'cancelled')) v (t, cal, ahead, st)
  where c.name = 'A';
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status)
  select c.id, k.id, 'theirs', now() + interval '7 days', now() + interval '7 days 1 hour', 'booked' from clients c join contacts k on k.client_id = c.id where c.name = 'C';
set local engine.bulk = off;
update calendars set active = false where slug = 'gone';

create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c;
grant select on fx to service_role;
create function pg_temp.states(p_title text) returns jsonb language sql as $$
  select public.booking_change_states((select a from fx), (select id from public.appointments where title = p_title)) $$;
grant execute on function pg_temp.states(text) to service_role;

set local role service_role;
select is(pg_temp.states('open'), '{"cancel": "open", "reschedule": "open"}', 'a calendar with both switches on, ahead of its window: both open');
select is(pg_temp.states('nocal'), '{"cancel": "closed", "reschedule": "closed"}', 'no calendar of ours (Calendly, Google, staff-made): both closed');
select is(pg_temp.states('off'), '{"cancel": "closed", "reschedule": "closed"}', 'both switches off: both closed');
select is(pg_temp.states('one'), '{"cancel": "open", "reschedule": "closed"}', 'cancel only (a confirmed booking too): the reschedule closed');
select is(pg_temp.states('gone'), '{"cancel": "open", "reschedule": "closed"}', 'a calendar the page no longer books: the reschedule closed, the cancel open');
select is(pg_temp.states('late'), '{"cancel": "closed", "reschedule": "closed"}', 'past the "until how long before" window: both closed');
select is(pg_temp.states('cancelled'), '{"cancel": "expired", "reschedule": "expired"}', 'a cancelled booking: expired');
select is(public.booking_change_states((select a from fx), (select id from public.appointments where title = 'theirs')), null, 'another client''s appointment: null');
reset role;

update clients set deleted_at = now(), deleted_from_status = 'active' where name = 'A';
set local role service_role;
select is(pg_temp.states('open'), null, 'a client in Deleted: null');
reset role;

select is((select count(*)::int from pg_proc where proname = 'booking_change_states' and pronamespace = 'public'::regnamespace), 1, 'one signature');
select ok(has_function_privilege('service_role', 'public.booking_change_states(bigint, bigint)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_change_states(bigint, bigint)', 'execute')
          and not has_function_privilege('anon', 'public.booking_change_states(bigint, bigint)', 'execute')
          and (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = 'public.booking_change_states(bigint, bigint)'::regprocedure),
          'service role only, a definer with an empty search_path');

select * from finish();
rollback;
