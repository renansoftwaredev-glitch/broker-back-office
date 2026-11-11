begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(49);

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

-- Booking (Task R5a-1): appointment_book, appointment_move, appointment_cancel and the staff alerts. Fixtures (superuser; rolled back):
-- M = owner of agency 1   S = staff of agency 1, assigned to A   O = owner of agency 2
-- Client A (agency 1, America/Chicago) and C (agency 2), back-dated one day (EF10). On A: contact ka (+13125550101, ka@example.test,
-- "Kim Avery"); a deal; S's schedule (Monday to Friday 9 to 5); calendars visit (personal, S, 60 minutes every 60, service "Diagnostic
-- visit" 60), menu (service menu, S) and team (round robin, S). mon is the Monday 7 to 13 days ahead.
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
insert into contacts (client_id, first_name, phone) select id, 'Cy', '+13125550199' from clients where name = 'C';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'AC' from pipeline_stages s;
set local engine.bulk = off;
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select id, '44444444-4444-4444-4444-444444444444', 'S', 'America/Chicago' from clients where name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d;
insert into services (client_id, name, duration_min) select id, 'Diagnostic visit', 60 from clients where name = 'A';
insert into calendars (client_id, name, slug, type, owner_user_id, service_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select c.id, v.n, v.s, v.t, v.u::uuid, case when v.s = 'visit' then (select id from services) end, 60, 60, 0, 365 from clients c,
    (values ('Visit', 'visit', 'personal', '44444444-4444-4444-4444-444444444444'), ('Menu', 'menu', 'service_menu', null),
            ('Team', 'team', 'round_robin', null)) v (n, s, t, u)
  where c.name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k, availability_schedules s;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ka,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'C') as kc,
       (select id from opportunities) as deal,
       (select id from calendars where slug = 'visit') as visit, (select id from calendars where slug = 'menu') as menu,
       (select id from calendars where slug = 'team') as team, (select id from services) as svc,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon,
       null::bigint as b1, null::bigint as b2, null::bigint as b3;
grant select, update on fx to authenticated, service_role;

create function pg_temp.at(p_day date, p_time time) returns timestamptz language sql as $$ select (p_day + p_time) at time zone 'America/Chicago' $$;
create function pg_temp.events(p_kind text, p_id bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = p_kind and e.subject_type = 'appointment' and e.subject_id = p_id
$$;

-- ---------------------------------------------------------------- booking as a member

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
update fx set b1 = appointment_book((select visit from fx), pg_temp.at((select mon from fx), '10:00'), p_contact => (select ka from fx),
                                    p_notes => '  Side gate  ', p_deal => (select deal from fx), p_timezone => 'America/New_York');
reset role;
select is((select row(a.contact_id, a.opportunity_id, a.title, a.ends_at - a.starts_at, a.calendar_id, a.assigned_user_id, a.service_id, a.booked_via,
                      a.notes, a.timezone, a.status)::text
           from appointments a where a.id = (select b1 from fx)),
  (select row(ka, deal, 'Diagnostic visit', interval '1 hour', visit, '44444444-4444-4444-4444-444444444444'::uuid, svc, 'staff', 'Side gate',
              'America/New_York', 'booked')::text from fx),
  'a member books: the end from the service''s length, the person, the service''s name as the title, booked_via staff');
select is(pg_temp.events('appointment.booked', (select b1 from fx)), 1::bigint, 'appointment.booked is emitted, as for every new appointment');
select is((select count(*) from notifications n where n.user_id = '44444444-4444-4444-4444-444444444444'
             and n.text like 'New booking: Diagnostic visit, Kim Avery, %' and n.link = '/clients/' || (select a from fx) || '/contacts/' || (select ka from fx)),
  1::bigint, 'the assigned person is told in the app (EN368 #3)');

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '10:00'), p_contact => (select ka from fx))$$,
  'BK001', 'SLOT_TAKEN', 'the same time again: SLOT_TAKEN');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '10:30'), p_contact => (select ka from fx))$$,
  'BK001', 'SLOT_TAKEN', 'a time that is not a start of the calendar: SLOT_TAKEN');
update fx set b2 = appointment_book((select visit from fx), pg_temp.at((select mon from fx), '11:00'), p_contact => (select ka from fx));
reset role;
select is((select count(*) from appointments where client_id = (select a from fx)), 2::bigint, 'a refused booking writes nothing');
select is((select count(*) from notifications n where n.text like 'New booking%'), 1::bigint, 'nobody is told of a booking they made themselves');
set local role authenticated;
reset role;
update calendars set type = 'class' where id = (select team from fx);
set local role authenticated;
select throws_ok($$select appointment_book((select team from fx), pg_temp.at((select mon from fx), '12:00'), p_contact => (select ka from fx))$$,
  'BK003', null, 'class bookings come later (R5c-2); round robin books since R5c-1 (round_robin.test.sql)');
reset role;
update calendars set type = 'round_robin' where id = (select team from fx);
set local role authenticated;
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'), p_contact => (select ka from fx),
                                           p_booked_via => 'booking_page')$$,
  '22023', null, 'a member books as staff only');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'), p_contact => (select kc from fx))$$,
  'BK005', null, 'another client''s contact reads as no contact');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'))$$,
  'BK005', null, 'a contact or a new one is needed');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'), p_contact => (select ka from fx),
                                           p_member => '11111111-1111-1111-1111-111111111111')$$,
  'BK007', null, 'only a member of the calendar');
select throws_ok($$select appointment_book((select menu from fx), pg_temp.at((select mon from fx), '12:00'), p_contact => (select ka from fx),
                                           p_service => (select svc from fx) + 1000)$$,
  'BK008', null, 'a service the calendar does not offer');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'), p_contact => (select ka from fx))$$,
  'BK002', null, 'another agency''s member: not found');
reset role;

-- ---------------------------------------------------------------- a new booker (the service role, as the public page will)

set local role service_role;
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'),
                                           p_new => '{"name": "Lee", "phone": "312 555 0101"}', p_booked_via => 'booking_page')$$,
  'BK005', null, 'a phone not in E.164 is refused (the app normalises it first)');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'),
                                           p_new => '{"name": " "}', p_booked_via => 'booking_page')$$,
  'BK005', null, 'a name and a phone or an email are needed');
update fx set b3 = appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'),
                                    p_new => '{"name": "Kimberly  Avery", "phone": "+13125550101", "email": "kim@other.test"}', p_booked_via => 'booking_page');
reset role;
select is((select contact_id from appointments where id = (select b3 from fx)), (select ka from fx), 'a booker with a known phone is that contact');
select is((select row(first_name, last_name, phone, email)::text from contacts where id = (select ka from fx)),
  row('Kim', 'Avery', '+13125550101', 'ka@example.test')::text, 'whose name, phone and email are never changed');
select is((select body ->> 'text' from activities where contact_id = (select ka from fx) and type = 'system' and body ->> 'text' like 'Booked with%'),
  'Booked with details that differ: name Kimberly Avery, email kim@other.test', 'a timeline note says what differs, for staff to choose');
select is((select booked_via from appointments where id = (select b3 from fx)), 'booking_page', 'the service role books as the booking page');
set local role service_role;
select lives_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '13:00'),
                                          p_new => '{"name": "kim avery", "email": "KA@example.test"}', p_booked_via => 'booking_page')$$,
  'a known email, any case, with the same details: matched');
reset role;
select is((select array_agg(contact_id) from appointments where calendar_id = (select visit from fx) and starts_at = pg_temp.at((select mon from fx), '13:00')),
  (select array[ka] from fx), 'to that contact (review m2: by email, with no phone given)');
select is((select count(*) from contacts where client_id = (select a from fx)), 1::bigint, 'and no contact is added');
select is((select count(*) from activities where contact_id = (select ka from fx) and body ->> 'text' like 'Booked with%'), 1::bigint,
  'no note when nothing differs');
set local role service_role;
select lives_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '14:00'),
                                          p_new => '{"name": "Rosa Maria Diaz", "phone": "+13125550188"}', p_booked_via => 'ai')$$,
  'an unknown booker is made a contact');
reset role;
select is((select row(first_name, last_name, phone, source)::text from contacts where phone = '+13125550188'),
  row('Rosa', 'Maria Diaz', '+13125550188', 'booking')::text, 'with source booking, the first word as the first name');
select is((select count(*) from private.automation_events e join contacts k on k.id = e.contact_id
           where e.kind = 'contact.created' and k.phone = '+13125550188'), 1::bigint, 'and contact.created fires (the intake carry)');
set local role service_role;
select lives_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '16:00'),
                                          p_new => '{"name": "Cy Other", "phone": "+13125550199"}', p_booked_via => 'booking_page')$$,
  'a booker whose phone only another client knows');
reset role;
select is((select k.client_id from appointments a join contacts k on k.id = a.contact_id where a.starts_at = pg_temp.at((select mon from fx), '16:00')),
  (select a from fx), 'is made a contact of this client: matching stays inside the client');

-- ---------------------------------------------------------------- moving and cancelling

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_move((select b1 from fx), pg_temp.at((select mon from fx), '11:00'))$$,
  'BK001', 'SLOT_TAKEN', 'a move onto another appointment: SLOT_TAKEN');
select lives_ok($$select appointment_move((select b1 from fx), pg_temp.at((select mon from fx), '10:00'))$$,
  'a move to its own time is fine (its old time is left out of the check)');
select lives_ok($$select appointment_move((select b1 from fx), pg_temp.at((select mon from fx), '15:00'))$$, 'a move to a free time');
reset role;
select is((select array[starts_at, ends_at] from appointments where id = (select b1 from fx)),
  (select array[pg_temp.at(mon, '15:00'), pg_temp.at(mon, '16:00')] from fx), 'it keeps its length');
select is(pg_temp.events('appointment.changed', (select b1 from fx)), 1::bigint, 'appointment.changed is emitted once (the move to its own time changed nothing)');
select is((select count(*) from notifications n where n.text like 'Appointment moved: Diagnostic visit, Kim Avery, %'), 1::bigint,
  'the assigned person hears of the move');
set local role authenticated;
select lives_ok($$select appointment_cancel((select b1 from fx), '  Customer called  ')$$, 'a member cancels');
reset role;
select is((select row(status, cancel_reason)::text from appointments where id = (select b1 from fx)), row('cancelled', 'Customer called')::text,
  'cancelled, with the reason');
select is((select e.payload -> 'match' ->> 'late' from private.automation_events e where e.kind = 'appointment.cancelled' and e.subject_id = (select b1 from fx)),
  'false', 'appointment.cancelled carries late (a week ahead: not late)');
select is((select count(*) from notifications n where n.text like 'Appointment cancelled: %'), 1::bigint, 'the assigned person hears of it');
set local role authenticated;
select throws_ok($$select appointment_cancel((select b1 from fx))$$, 'BK006', null, 'a cancelled appointment cannot be cancelled again');
select throws_ok($$select appointment_move((select b1 from fx), pg_temp.at((select mon from fx), '16:00'))$$, 'BK006', null, 'nor moved');
select lives_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '10:00'), p_contact => (select ka from fx))$$,
  'its old time is free again');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select throws_ok($$select appointment_cancel((select b2 from fx))$$, 'BK006', null, 'another agency''s member: not found (no oracle)');
select throws_ok($$select appointment_move((select b2 from fx), pg_temp.at((select mon from fx), '16:00'))$$, 'BK006', null, 'the same for a move');
reset role;

-- review I1: a move keeps the appointment's own length, whatever its service says today. B2 (11:00, 60 minutes) moves next to B3 (12:00)
-- after the service is shortened to 30 minutes; then the calendar's service is switched and B2 still moves, with its own hour.
update services set duration_min = 30 where id = (select svc from fx);
update calendars set slot_interval_min = 30 where slug = 'visit'; -- so 11:30 is a start
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_move((select b2 from fx), pg_temp.at((select mon from fx), '11:30'))$$,
  'BK001', 'SLOT_TAKEN', 'a move is checked with its own 60 minutes after the service became 30: it would overlap 12:00');
reset role;
insert into services (client_id, name, duration_min) select a, 'Tune-up', 45 from fx;
update calendars set service_id = (select id from services where name = 'Tune-up') where slug = 'visit';
set local role authenticated;
select lives_ok($$select appointment_move((select b2 from fx), pg_temp.at((select mon from fx), '15:00'))$$,
  'after the calendar''s service is switched, its appointment still moves (no BK008)');
reset role;
select is((select ends_at - starts_at from appointments where id = (select b2 from fx)), interval '1 hour', 'with its own hour');

-- review n5: a move whose person left the calendar says so
delete from calendar_members where calendar_id = (select visit from fx);
set local role authenticated;
select throws_ok($$select appointment_move((select b3 from fx), pg_temp.at((select mon from fx), '15:30'))$$,
  'BK007', null, 'a move whose person is no longer on the calendar: BK007, not "just taken"');
reset role;

-- an appointment made before calendars (no calendar, no person) still moves, unchecked
insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'Old', pg_temp.at(mon, '09:00'), pg_temp.at(mon, '09:30') from fx;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select appointment_move((select id from appointments where title = 'Old'), pg_temp.at((select mon from fx), '09:15'))$$,
  'an appointment with no calendar moves as before');
reset role;

select * from finish();
rollback;
