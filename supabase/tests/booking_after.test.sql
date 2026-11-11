begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(121);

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

-- Task R5b-3: after a booking (change links, one-time links, the default booking page, Confirm new bookers' hold, redaction).
-- Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1, S = staff of agency 1 on client A (on no calendar), O = owner of agency 2
-- Client A (agency 1, Chicago, link "a") with a location (phone); client C (agency 2, link "c") with its own calendar cc.
-- Schedule sm (M, Chicago, every day 0 to 24). Calendars on A: cal (personal, M, 60 min every 60, notice 0, 365 days) and cal2 (the same);
-- menu (service menu, not bookable on the page). mon is the Monday 7 to 13 days ahead.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@a.test'),
  ('22222222-2222-2222-2222-222222222222', 's@a.test'),
  ('33333333-3333-3333-3333-333333333333', 'o@c.test');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '22222222-2222-2222-2222-222222222222', 'staff'),
               ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '22222222-2222-2222-2222-222222222222' from clients where name = 'A';
insert into locations (client_id, name, phone) select id, 'Main', '+13125550100' from clients where name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name, last_name, phone, email)
  select id, 'Pat', 'Lee', '+13125550111', 'pat@example.test' from clients where name = 'A';
set local engine.bulk = off;
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select c.id, v.u::uuid, 'sm', 'America/Chicago' from clients c
  join (values ('A', '11111111-1111-1111-1111-111111111111'), ('C', '33333333-3333-3333-3333-333333333333')) v (n, u) on v.n = c.name;
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '00:00', '24:00' from availability_schedules s, generate_series(0, 6) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select c.id, v.n, v.n, v.t, case when v.t = 'personal' then v.u::uuid end, 60, 60, 0, 365
  from clients c join (values (1, 'A', 'cal', 'personal', '11111111-1111-1111-1111-111111111111'), (2, 'A', 'cal2', 'personal', '11111111-1111-1111-1111-111111111111'),
                              (3, 'A', 'menu', 'service_menu', null), (4, 'C', 'cc', 'personal', '33333333-3333-3333-3333-333333333333')) v (o, cn, n, t, u)
    on v.cn = c.name
  order by v.o;
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k join availability_schedules s on s.client_id = k.client_id where k.slug in ('cal', 'cal2', 'menu', 'cc');

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from calendars where slug = 'cal') as cal, (select id from calendars where slug = 'cal2') as cal2,
       (select id from calendars where slug = 'menu') as menu, (select id from calendars where slug = 'cc') as cc,
       (select id from contacts where first_name = 'Pat') as pat,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon;
grant select on fx to authenticated, service_role;
create function pg_temp.at(p_hour int, p_days int default 0) returns timestamptz language sql as $$
  select ((select mon from fx) + p_days + make_time(p_hour, 0, 0)) at time zone 'America/Chicago' $$;
create function pg_temp.booker(p_name text, p_phone text, p_email text) returns jsonb language sql as $$
  select jsonb_build_object('name', p_name, 'phone', p_phone, 'email', p_email, 'reminders', false, 'offers', false) $$;
create function pg_temp.events(p_kind text, p_subject bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = p_kind and e.subject_type = 'appointment' and e.subject_id = p_subject $$;
create function pg_temp.book(p_calendar bigint, p_at timestamptz, p_name text, p_phone text, p_email text, p_confirm bytea default null,
                             p_once bytea default null) returns bigint language sql as $$
  select (public.booking_page_book(p_calendar, p_at, pg_temp.booker(p_name, p_phone, p_email), 'America/New_York', '{}', p_confirm, p_once)
          ->> 'appointment_id')::bigint $$;
grant execute on function pg_temp.at(int, int), pg_temp.booker(text, text, text), pg_temp.book(bigint, timestamptz, text, text, text, bytea, bytea),
                          pg_temp.events(text, bigint) to service_role;
grant select on private.automation_events to service_role;

-- ---------------------------------------------------------------- 1. link parts kept

insert into clients (agency_id, name) select id, 'Cancel' from agencies where name = 'agency-1';
insert into clients (agency_id, name) select id, 'Reschedule' from agencies where name = 'agency-1';
select ok((select bool_and(booking_slug ~ '^(cancel|reschedule)-[0-9]+$') from clients where name in ('Cancel', 'Reschedule')),
          'cancel and reschedule are kept for the change links: a client of that name takes its id');
select throws_ok($$update clients set booking_slug = 'cancel' where name = 'A'$$, '23514', null, 'and no client''s link part may be one');

-- ---------------------------------------------------------------- 2. the change policy

select is((select row(allow_cancel, allow_reschedule, change_hours, change_message)::text from calendars where slug = 'cal'),
          row(true, true, 24, null::text)::text, 'a calendar allows cancel and reschedule until 24 hours before, by default [A]');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select calendar_save((select a from fx), (select cal2 from fx),
                    (select to_jsonb(k) || '{"allow_cancel": false, "change_hours": 48, "change_message": "Call us to change it."}' from calendars k where k.slug = 'cal2'))$$,
                'an owner saves the policy');
reset role;
select is((select row(allow_cancel, allow_reschedule, change_hours, change_message)::text from calendars where slug = 'cal2'),
          row(false, true, 48, 'Call us to change it.')::text, 'kept as saved');
select is((select count(*) from audit_log where action = 'settings.calendars.update' and object_id = (select cal2 from fx)::text), 1::bigint, 'and audit-logged');
select throws_ok($$update calendars set change_hours = 721 where slug = 'cal'$$, '23514', null, 'at most 30 days');
update calendars set allow_cancel = true, change_hours = 24, change_message = null where slug = 'cal2';
set local role service_role;
select is((booking_page_view('a', 'cal') - array['calendar_id', 'client_id']) ->> 'change_hours', '24', 'the page reads the policy');
reset role;

-- ---------------------------------------------------------------- 3. the default booking page

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is(client_booking_path((select a from fx)), '/b/a/cal', 'none chosen: the oldest calendar the page books');
update clients set calendar_default_id = (select cal2 from fx) where id = (select a from fx);
select is(client_booking_path((select a from fx)), '/b/a/cal2', 'the chosen one');
reset role;
update calendars set active = false where slug = 'cal2';
set local role authenticated;
select is(client_booking_path((select a from fx)), '/b/a/cal', 'the chosen one turned off: the first that books');
reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is(client_booking_path((select a from fx)), null, 'another agency''s member reads nothing of it');
reset role;
set local role service_role;
select is(client_booking_path((select a from fx)), '/b/a/cal', 'the service role (the engine) reads it');
reset role;
update calendars set active = false where slug = 'cal';
set local role service_role;
select is(client_booking_path((select a from fx)), null, 'no calendar takes bookings: none (the app keeps clients.booking_url)');
reset role;
update calendars set active = true where slug in ('cal', 'cal2');
select throws_ok($$update clients set calendar_default_id = (select cc from fx) where id = (select a from fx)$$, '23503', null,
                 'another client''s calendar is never the default');
select throws_ok($$update clients set calendar_default_id = (select cal from fx) where id = (select c from fx)$$, '23503', null, 'nor the other way round');
select ok(not has_function_privilege('anon', 'public.client_booking_path(bigint)', 'execute'), 'anon cannot read it');
-- a calendar deleted clears the choice; a client whose default calendar exists can still be deleted (the foreign keys run both ways)
insert into calendars (client_id, name, slug, type, owner_user_id) select a, 'gone', 'gone', 'personal', '11111111-1111-1111-1111-111111111111' from fx;
update clients set calendar_default_id = (select id from calendars where slug = 'gone') where id = (select a from fx);
delete from calendars where slug = 'gone';
select is((select calendar_default_id from clients where id = (select a from fx)), null, 'deleting the default calendar clears the choice');
update clients set calendar_default_id = (select cc from fx) where id = (select c from fx);
select lives_ok($$delete from clients where id = (select c from fx)$$, 'a client with a default calendar is deleted as before');
select is((select count(*) from calendars where slug = 'cc'), 0::bigint, 'with its calendars');
-- fix round 1 (m5, EN410): a booking link saved in Settings, Connections (Calendly, say) stays the link until the owner picks a calendar
update clients set booking_url = 'https://calendly.com/a-test', calendar_default_id = null where id = (select a from fx);
set local role service_role;
select is(client_booking_path((select a from fx)), null, 'a saved link and no calendar picked: the saved link stays (no path)');
reset role;
update clients set calendar_default_id = (select cal2 from fx) where id = (select a from fx);
set local role service_role;
select is(client_booking_path((select a from fx)), '/b/a/cal2', 'a calendar picked: it takes over');
reset role;
update calendars set active = false where slug = 'cal2';
set local role service_role;
select is(client_booking_path((select a from fx)), null, 'the picked one turned off: the saved link again, never another calendar');
reset role;
update calendars set active = true where slug = 'cal2';
update clients set booking_url = null, calendar_default_id = null where id = (select a from fx);

-- ---------------------------------------------------------------- 4. change links

set local role service_role;
create temp table ap on commit drop as select pg_temp.book((select cal from fx), pg_temp.at(9), 'Ann Doe', '+13125550120', 'ann@example.test') as id;
reset role;
grant select on ap to service_role;
-- fix round 1 (m2, S08): an appointment of another client (D, agency 2)
insert into clients (agency_id, name, timezone) select id, 'D', 'America/Chicago' from agencies where name = 'agency-2';
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone) select id, 'Dee', '+13125550190' from clients where name = 'D';
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status)
  select k.client_id, k.id, 'D''s visit', pg_temp.at(9, 4), pg_temp.at(10, 4), 'booked' from contacts k join clients c on c.id = k.client_id where c.name = 'D';
set local engine.bulk = off;
create temp table other on commit drop as select id from appointments where title = 'D''s visit';
grant select on other to service_role;
set local role service_role;
select lives_ok($$select booking_change_issue((select a from fx), (select id from ap), sha256('chg-ann'::bytea))$$, 'the server keeps the link''s hash');
select throws_ok($$select booking_change_issue((select a from fx), (select id from other), sha256('chg-other'::bytea))$$, 'BK006', null,
                 'another client''s appointment is never this client''s link');
select lives_ok($$select booking_change_issue((select a from fx), (select id from ap), sha256('chg-ann'::bytea))$$, 'again: the same link');
select throws_ok($$select booking_change_issue((select a from fx), (select pat from fx), sha256('x'::bytea))$$, 'BK006', null,
                 'not an appointment of that client');
select is((select row(v ->> 'cancel', v ->> 'reschedule', v ->> 'business', v ->> 'phone', v ->> 'timezone', v ->> 'client', v ->> 'calendar', v ->> 'hours')::text
           from booking_change_view(sha256('chg-ann'::bytea)) v),
          row('open', 'open', 'A', '+13125550100', 'America/New_York', 'a', 'cal', '24')::text, 'the link''s page: both open, in the booker''s zone');
select is(booking_change_view(sha256('nobody'::bytea)), null, 'a token nobody holds: nothing');
select ok(exists (select 1 from booking_change_slots(sha256('chg-ann'::bytea), pg_temp.at(0), pg_temp.at(0, 1), 'America/Chicago') s
                  where s.starts_at = pg_temp.at(9)),
          'its own time is not taken for its reschedule');
select ok(not exists (select 1 from booking_change_slots(sha256('nobody'::bytea), pg_temp.at(0), pg_temp.at(0, 1), 'America/Chicago')), 'an unknown token: no times');
select is(booking_change_take(sha256('chg-ann'::bytea), 'reschedule', '203.0.113.9'), null, 'a change try is counted');
select throws_ok($$select booking_change_take(sha256('chg-ann'::bytea), 'delete', '203.0.113.9')$$, '22023', null, 'cancel or reschedule only');
reset role;
select is((select count(*) from private.booking_hits where kind = 'change' and ip_hash = sha256('203.0.113.9'::bytea)), 1::bigint, 'one change hit, by the IP''s hash');
-- ten an hour [A]
insert into private.booking_hits (client_id, calendar_id, kind, ip_hash)
  select a, cal, 'change', sha256('203.0.113.9'::bytea) from fx, generate_series(1, 9);
set local role service_role;
select is(booking_change_take(sha256('chg-ann'::bytea), 'cancel', '203.0.113.9'), 'ip', 'the eleventh in an hour from one IP: refused');
select is(booking_change_take(sha256('chg-ann'::bytea), 'cancel', '203.0.113.10'), null, 'another IP goes on');
-- the move
select is(booking_change_move(sha256('chg-ann'::bytea), pg_temp.at(11)), null, 'moved to a free time');
reset role;
select is((select row(starts_at, ends_at, timezone)::text from appointments where id = (select id from ap)),
          row(pg_temp.at(11), pg_temp.at(12), 'America/New_York')::text, 'its length and the booker''s zone are kept');
select is(pg_temp.events('appointment.changed', (select id from ap)), 1::bigint, 'appointment.changed: the reminders'' waits move');
select is((select count(*) from notifications where user_id = '11111111-1111-1111-1111-111111111111' and text like 'Appointment moved: %'), 1::bigint,
          'its person is told');
set local role service_role;
create temp table ap2 on commit drop as select pg_temp.book((select cal from fx), pg_temp.at(14), 'Bo Ray', '+13125550121', 'bo@example.test') as id;
select throws_ok($$select booking_change_move(sha256('chg-ann'::bytea), pg_temp.at(14))$$, 'BK001', null, 'a taken time is not booked');
reset role;
-- fix round 1 (m2, S04): the calendar turned off under a live link: its page books nothing, so no reschedule; the cancel stays open
update calendars set active = false where slug = 'cal';
set local role service_role;
select is((select row(v ->> 'cancel', v ->> 'reschedule')::text from booking_change_view(sha256('chg-ann'::bytea)) v), row('open', 'closed')::text,
          'the calendar turned off: reschedule closed, cancel still open');
select is(booking_change_move(sha256('chg-ann'::bytea), pg_temp.at(15)), 'closed', 'and a move changes nothing');
reset role;
update calendars set active = true where slug = 'cal';
-- the policy
update calendars set allow_reschedule = false where slug = 'cal';
set local role service_role;
select is((select row(v ->> 'cancel', v ->> 'reschedule')::text from booking_change_view(sha256('chg-ann'::bytea)) v), row('open', 'closed')::text,
          'reschedule turned off: closed, cancel still open');
select is(booking_change_move(sha256('chg-ann'::bytea), pg_temp.at(15)), 'closed', 'and a move changes nothing');
select ok(not exists (select 1 from booking_change_slots(sha256('chg-ann'::bytea), pg_temp.at(0), pg_temp.at(0, 1), 'America/Chicago')), 'and offers no times');
select is(booking_change_take(sha256('chg-ann'::bytea), 'reschedule', '203.0.113.11'), 'closed', 'and its try is not counted');
reset role;
update calendars set allow_reschedule = true, allow_cancel = false where slug = 'cal';
set local role service_role;
select is((select row(v ->> 'cancel', v ->> 'reschedule')::text from booking_change_view(sha256('chg-ann'::bytea)) v), row('closed', 'open')::text,
          'cancel turned off: closed, reschedule open');
select is(booking_change_cancel(sha256('chg-ann'::bytea)), 'closed', 'and a cancel changes nothing');
reset role;
update calendars set allow_cancel = true, change_hours = 720, change_message = 'Changes within 30 days: please call.' where slug = 'cal';
set local role service_role;
select is((select row(v ->> 'cancel', v ->> 'reschedule', v ->> 'message')::text from booking_change_view(sha256('chg-ann'::bytea)) v),
          row('closed', 'closed', 'Changes within 30 days: please call.')::text, 'inside the window: both closed, with the calendar''s message');
select is(booking_change_cancel(sha256('chg-ann'::bytea)), 'closed', 'a cancel inside the window changes nothing');
reset role;
select is((select status from appointments where id = (select id from ap)), 'booked', 'still booked');
update calendars set change_hours = 24, change_message = null where slug = 'cal';
-- the cancel
set local role service_role;
select is(booking_change_cancel(sha256('chg-ann'::bytea)), null, 'the customer cancels');
reset role;
select is((select row(status, cancel_reason)::text from appointments where id = (select id from ap)), row('cancelled', 'Cancelled by the customer')::text,
          'cancelled, with the reason');
select is(pg_temp.events('appointment.cancelled', (select id from ap)), 1::bigint, 'appointment.cancelled: the reminders end');
select is((select count(*) from notifications where user_id = '11111111-1111-1111-1111-111111111111' and text like 'Appointment cancelled: %'), 1::bigint,
          'its person is told');
set local role service_role;
select is((select row(v ->> 'cancel', v ->> 'reschedule')::text from booking_change_view(sha256('chg-ann'::bytea)) v), row('expired', 'expired')::text,
          'a cancelled booking''s link has expired');
select is(booking_change_cancel(sha256('chg-ann'::bytea)), 'expired', 'and does nothing');
select is(booking_change_move(sha256('chg-ann'::bytea), pg_temp.at(16)), 'expired', 'nor moves it');
select is(booking_change_take(sha256('chg-ann'::bytea), 'cancel', '203.0.113.12'), 'expired', 'its try is not counted');
select is(booking_change_cancel(sha256('nobody'::bytea)), 'expired', 'an unknown token reads the same');
reset role;
-- a visit whose time has come
set local engine.bulk = on;
insert into appointments (client_id, contact_id, calendar_id, assigned_user_id, title, starts_at, ends_at, status)
  select a, pat, cal, '11111111-1111-1111-1111-111111111111', 'Past', now() - interval '1 hour', now(), 'booked' from fx;
set local engine.bulk = off;
insert into private.booking_changes (appointment_id, client_id, token_hash) select id, client_id, sha256('chg-past'::bytea) from appointments where title = 'Past';
set local role service_role;
select is(booking_change_view(sha256('chg-past'::bytea)) ->> 'cancel', 'expired', 'a link expires at its visit''s start');
reset role;
-- a client in Deleted: nothing, as for a token nobody holds
insert into private.booking_changes (appointment_id, client_id, token_hash) select id, (select a from fx), sha256('chg-bo'::bytea) from ap2;
update clients set deleted_at = now(), deleted_from_status = 'active' where id = (select a from fx);
set local role service_role;
select is(booking_change_view(sha256('chg-past'::bytea)), null, 'a client in Deleted: the same as unknown');
select is(booking_change_cancel(sha256('chg-past'::bytea)), 'expired', 'and changes nothing');
-- fix round 1 (m2, S06): a booking still to come, its link open before the client went to Deleted
select is(booking_change_cancel(sha256('chg-bo'::bytea)), 'expired', 'a Deleted client''s booking still to come: its cancel link changes nothing');
select is(booking_change_move(sha256('chg-bo'::bytea), pg_temp.at(16)), 'expired', 'nor its reschedule link');
reset role;
update clients set deleted_at = null, deleted_from_status = null where id = (select a from fx);
select is((select row(status, starts_at)::text from appointments where id = (select id from ap2)), row('booked', pg_temp.at(14))::text, 'still booked, at its time');
-- staff own appointments without a calendar (made before calendars): never changed online
set local engine.bulk = on;
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status)
  select a, pat, 'Old', pg_temp.at(9, 3), pg_temp.at(10, 3), 'booked' from fx;
set local engine.bulk = off;
insert into private.booking_changes (appointment_id, client_id, token_hash) select id, client_id, sha256('chg-old'::bytea) from appointments where title = 'Old';
set local role service_role;
select is((select row(v ->> 'cancel', v ->> 'reschedule')::text from booking_change_view(sha256('chg-old'::bytea)) v), row('closed', 'closed')::text,
          'an appointment on no calendar: call the business');
reset role;

-- ---------------------------------------------------------------- 5. one-time links

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select ok((select m.until between now() + interval '7 days' - interval '1 minute' and now() + interval '7 days'
           from (select booking_once_make((select a from fx), (select cal from fx), sha256('once-1'::bytea), (select pat from fx)) as until) m),
          'an owner makes a one-time link: 7 days [A]');
select throws_ok($$select booking_once_make((select a from fx), (select menu from fx), sha256('once-x'::bytea), null)$$, 'BK002', null,
                 'only for a calendar the page books');
select throws_ok($$select booking_once_make((select a from fx), (select cal from fx), sha256('once-x'::bytea), 999999)$$, 'BK005', null,
                 'a contact of the client only');
select throws_ok($$select booking_once_make((select a from fx), (select cal from fx), '\x00'::bytea, null)$$, '22023', null, 'a token''s hash only');
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select booking_once_make((select a from fx), (select cal from fx), sha256('once-s'::bytea), null)$$, 'CR007', null,
                 'staff not on the calendar may not');
reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select booking_once_make((select a from fx), (select cal from fx), sha256('once-o'::bytea), null)$$, '42501', null,
                 'another agency''s owner may not');
reset role;
set local role service_role;
select is((select row(v ->> 'state', v ->> 'business', v ->> 'client', v ->> 'calendar')::text from booking_once_view(sha256('once-1'::bytea)) v),
          row('open', 'A', 'a', 'cal')::text, 'the link''s page books its calendar');
select is(booking_once_view(sha256('nobody'::bytea)), null, 'a token nobody holds: nothing');
create temp table ap3 on commit drop as
  select pg_temp.book((select cal from fx), pg_temp.at(9, 1), 'Cy Fox', '+13125550122', 'cy@example.test', null, sha256('once-1'::bytea)) as id;
select ok((select id from ap3) is not null, 'a booking through it');
select throws_ok($$select pg_temp.book((select cal from fx), pg_temp.at(10, 1), 'Di Lo', '+13125550123', 'di@example.test', null, sha256('once-1'::bytea))$$,
                 'BK025', null, 'one booking only');
select is(booking_once_view(sha256('once-1'::bytea)) ->> 'state', 'expired', 'then its page has expired');
reset role;
select is((select appointment_id from private.booking_once where token_hash = sha256('once-1'::bytea)), (select id from ap3), 'it names its booking');
insert into private.booking_once (token_hash, client_id, calendar_id, expires_at)
  select sha256('once-old'::bytea), a, cal, now() - interval '1 minute' from fx
  union all select sha256('once-2'::bytea), a, cal2, now() + interval '1 day' from fx;
set local role service_role;
select throws_ok($$select pg_temp.book((select cal from fx), pg_temp.at(10, 1), 'Di Lo', '+13125550123', 'di@example.test', null, sha256('once-old'::bytea))$$,
                 'BK025', null, 'past its days');
select is(booking_once_view(sha256('once-old'::bytea)) ->> 'state', 'expired', 'reads expired');
select throws_ok($$select pg_temp.book((select cal from fx), pg_temp.at(10, 1), 'Di Lo', '+13125550123', 'di@example.test', null, sha256('once-2'::bytea))$$,
                 'BK025', null, 'another calendar''s link books nothing here');
select throws_ok($$select pg_temp.book((select cal from fx), pg_temp.at(10, 1), 'Di Lo', '+13125550123', 'di@example.test', null, sha256('nobody'::bytea))$$,
                 'BK025', null, 'nor a token nobody holds');
reset role;
update calendars set active = false where slug = 'cal2';
set local role service_role;
select is(booking_once_view(sha256('once-2'::bytea)) ->> 'state', 'expired', 'a calendar turned off: its links have expired');
reset role;
update calendars set active = true where slug = 'cal2';

-- ---------------------------------------------------------------- 6. Confirm new bookers: the events wait

update calendars set confirm_new_bookers = true where slug = 'cal';
update contacts set timezone = 'America/Denver' where id = (select pat from fx); -- a zone of the contact's own (m6, below)
set local role service_role;
create temp table ap4 on commit drop as
  select pg_temp.book((select cal from fx), pg_temp.at(9, 2), 'Ed Moss', '+13125550124', 'ed@example.test', sha256('cf-ed'::bytea)) as id;
create temp table ap5 on commit drop as
  select pg_temp.book((select cal from fx), pg_temp.at(10, 2), 'Pat Lee', '+13125550111', 'pat@example.test', sha256('cf-pat'::bytea)) as id;
reset role;
select is(pg_temp.events('appointment.booked', (select id from ap4)), 0::bigint, 'a new booker''s appointment.booked waits for the confirmation');
select is((select count(*) from notifications where text like 'New booking: %Ed Moss%'), 1::bigint, 'its person is still told at once');
select is(pg_temp.events('appointment.booked', (select id from ap5)), 1::bigint, 'a known booker''s goes at once (no link)');
insert into private.booking_changes (appointment_id, client_id, token_hash) select id, (select a from fx), sha256('chg-ed'::bytea) from ap4;
set local role service_role;
select is(booking_change_move(sha256('chg-ed'::bytea), pg_temp.at(12, 2)), null, 'the waiting booking is moved');
reset role;
select is(pg_temp.events('appointment.changed', (select id from ap4)), 0::bigint, 'its appointment.changed waits too');
set local role service_role;
select is(booking_confirm_use(sha256('cf-ed'::bytea)), true, 'the customer confirms');
reset role;
select is(row(pg_temp.events('appointment.booked', (select id from ap4)), pg_temp.events('appointment.confirmed', (select id from ap4)))::text,
          row(1, 1)::text, 'then appointment.booked goes, once, and appointment.confirmed');
select is((select held from private.booking_confirms where appointment_id = (select id from ap4)), false, 'no longer waiting');
set local role service_role;
select is(booking_change_move(sha256('chg-ed'::bytea), pg_temp.at(13, 2)), null, 'moved again');
reset role;
select is(pg_temp.events('appointment.changed', (select id from ap4)), 1::bigint, 'now its move is an event');
-- the team confirms instead
set local role service_role;
create temp table ap6 on commit drop as
  select pg_temp.book((select cal from fx), pg_temp.at(15, 2), 'Flo Kim', '+13125550125', 'flo@example.test', sha256('cf-flo'::bytea)) as id;
grant select on ap6 to authenticated;
reset role;
select is(pg_temp.events('appointment.booked', (select id from ap6)), 0::bigint, 'waiting');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select appointment_status_set((select id from ap6), 'confirmed')$$, 'the owner sets it confirmed');
reset role;
select is(pg_temp.events('appointment.booked', (select id from ap6)), 1::bigint, 'its appointment.booked goes then');
-- fix round 1 (m1): while it waits, no appointment event at all (a cancel or a no-show of a booking nobody confirmed starts no workflow),
-- and its confirmation link follows a move
set local role service_role;
create temp table ap7 on commit drop as
  select pg_temp.book((select cal from fx), pg_temp.at(16, 2), 'Gus Hale', '+13125550126', 'gus@example.test', sha256('cf-gus'::bytea)) as id;
create temp table ap8 on commit drop as
  select pg_temp.book((select cal from fx), pg_temp.at(17, 2), 'Hal Ive', '+13125550127', 'hal@example.test', sha256('cf-hal'::bytea)) as id;
reset role;
insert into private.booking_changes (appointment_id, client_id, token_hash) select id, (select a from fx), sha256('chg-gus'::bytea) from ap7;
set local role service_role;
select is(booking_change_move(sha256('chg-gus'::bytea), pg_temp.at(8)), null, 'a waiting booking moved earlier');
reset role;
select is((select expires_at from private.booking_confirms where appointment_id = (select id from ap7)), pg_temp.at(8),
          'its confirmation link now ends at the new start');
set local role service_role;
select is(booking_change_cancel(sha256('chg-gus'::bytea)), null, 'then cancelled by the customer, never confirmed');
reset role;
select is(pg_temp.events('appointment.cancelled', (select id from ap7)), 0::bigint, 'no appointment.cancelled for a booking nobody confirmed');
update appointments set status = 'no_show' where id = (select id from ap8);
select is(pg_temp.events('appointment.no_show', (select id from ap8)), 0::bigint, 'nor appointment.no_show');
select is((select count(*) from activities a join ap8 on a.body ->> 'text' = format('Appointment "%s" marked no-show', (select title from appointments where id = ap8.id))),
          1::bigint, 'the timeline still says so');
update appointments set status = 'confirmed' where id = (select id from ap7);
select is(row(pg_temp.events('appointment.booked', (select id from ap7)), pg_temp.events('appointment.confirmed', (select id from ap7)))::text,
          row(1, 1)::text, 'confirmed by the team after the cancel: appointment.booked once, then appointment.confirmed');
-- fix round 2 (n2): a waiting booking cancelled, then set back to booked by the team, still waits (no "booked again")
update appointments set status = 'cancelled' where id = (select id from ap8);
update appointments set status = 'booked' where id = (select id from ap8);
select is(pg_temp.events('appointment.booked', (select id from ap8)), 0::bigint, 'a waiting booking cancelled and booked again by the team: no appointment.booked');
-- fix round 1 (m6): the booker's zone goes on a contact the booking makes, never on one it matched
select is((select timezone from contacts where email = 'ann@example.test'), 'America/New_York', 'a new booker''s contact gets the zone they booked in');
select is((select timezone from contacts where id = (select pat from fx)), 'America/Denver', 'a matched contact keeps its own zone');
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone, email) select a, 'Quinn', '+13125550128', 'quinn@example.test' from fx;
set local engine.bulk = off;
set local role service_role;
select ok(pg_temp.book((select cal from fx), pg_temp.at(18, 2), 'Quinn Ash', '+13125550128', 'quinn@example.test') is not null, 'a known booker with no zone books');
select ok(booking_page_book((select cal from fx), pg_temp.at(19, 2), pg_temp.booker('Rae Vo', '+13125550129', 'rae@example.test'), '+05', '{}', null) is not null,
          'a booker whose zone is only an offset books');
reset role;
select is((select timezone from contacts where email = 'quinn@example.test'), null, 'a matched contact with no zone is left with none');
select is((select timezone from contacts where email = 'rae@example.test'), null, 'an offset is no contact''s zone (the contacts check refuses it): none');
-- fix round 2 (n1): the page saves a lead as soon as the phone is typed (Started leads, on [A]); that contact is the booking's own, so it
-- takes the zone booked in, as it takes the name and email it lacked
set local role service_role;
select lives_ok($$select booking_page_lead((select cal from fx), '{"name": "Sol Kai", "phone": "+13125550131"}', '198.51.100.7')$$,
                'the page saves the lead first');
select ok(booking_page_book((select cal from fx), pg_temp.at(20, 2), pg_temp.booker('Sol Kai', '+13125550131', 'sol@example.test'), 'Pacific/Honolulu', '{}', null)
          is not null, 'then the booking, made in Honolulu');
reset role;
select is((select timezone from contacts where phone = '+13125550131'), 'Pacific/Honolulu', 'the lead''s contact takes the zone booked in');

-- ---------------------------------------------------------------- 7. grants and shapes

select ok(not has_function_privilege('authenticated', 'public.booking_change_issue(bigint, bigint, bytea)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_change_view(bytea)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_change_slots(bytea, timestamptz, timestamptz, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_change_take(bytea, text, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_change_cancel(bytea)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_change_move(bytea, timestamptz)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_once_view(bytea)', 'execute')
          and not has_function_privilege('anon', 'public.booking_change_view(bytea)', 'execute')
          and not has_function_privilege('anon', 'public.booking_once_make(bigint, bigint, bytea, bigint)', 'execute')
          and not has_function_privilege('service_role', 'public.booking_once_make(bigint, bigint, bytea, bigint)', 'execute')
          and has_function_privilege('authenticated', 'public.booking_once_make(bigint, bigint, bytea, bigint)', 'execute')
          and has_function_privilege('service_role', 'public.booking_change_move(bytea, timestamptz)', 'execute'),
          'the change and one-time functions: the service role''s, but making a one-time link (members)');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('booking_change_issue', 'booking_change_view', 'booking_change_slots', 'booking_change_take',
                                                        'booking_change_cancel', 'booking_change_move', 'booking_once_make', 'booking_once_view',
                                                        'booking_page_book', 'client_booking_path')
             and p.prosecdef and p.proconfig = array['search_path=""']), 10::bigint, 'each one signature, a definer with an empty search_path');
select ok(not has_function_privilege('authenticated', 'private.booking_change_of(bytea)', 'execute')
          and not has_function_privilege('service_role', 'private.booking_change_state(public.appointments, public.calendars, text)', 'execute'),
          'the private helpers are no one''s');

-- ---------------------------------------------------------------- 8. redaction

select is(private.redact_text('Move it: https://app.example.test/b/reschedule/' || repeat('A', 43) || ' or cancel https://app.example.test/b/cancel/' || repeat('b', 43)),
          'Move it: [reschedule link] or cancel [cancel link]', 'the change links are never kept');
select is(private.redact_text('app.example.test/b/reschedule/' || repeat('A', 43) || ' app.example.test%2Fb%252Fcancel%2F' || repeat('b', 43)),
          '[reschedule link] [cancel link]', 'bare, and with encoded slashes');
select is(private.redact_text('Book at https://app.example.test/b/a/cal'), 'Book at https://app.example.test/b/a/cal', 'a calendar''s own link stays');

select * from finish();
rollback;
