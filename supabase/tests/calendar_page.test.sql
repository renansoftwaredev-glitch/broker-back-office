begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(68);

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

-- Task R5a-3: status changes through appointment_status_set (carry C181: no reviving a cancelled appointment over a rebooked time),
-- notes through appointment_notes_set, members without the status column grant, staff on their own calendars only, and the "Book anyway"
-- reasons of appointment_book (EN373). Fixtures (superuser; rolled back):
-- M = owner of agency 1   S = staff, assigned to A, on calendar visit   T = staff, assigned to A, on no calendar   O = owner of agency 2
-- Client A (agency 1, America/Chicago), back-dated one day. Contact ka; a deal. S's schedule Monday to Friday 9 to 5; calendar visit
-- (personal, S, 60 minutes every 60, notice 120 minutes, 30 days ahead). mon is the Monday 7 to 13 days ahead.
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
  select c.agency_id, c.id, u::uuid from clients c, unnest(array['44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555555']) u
  where c.name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name, last_name, phone) select id, 'Kim', 'Avery', '+13125550101' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'AC' from pipeline_stages s;
set local engine.bulk = off;
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select id, '44444444-4444-4444-4444-444444444444', 'S', 'America/Chicago' from clients where name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select id, 'Visit', 'visit', 'personal', '44444444-4444-4444-4444-444444444444', 60, 60, 120, 30 from clients where name = 'A';
-- fix round 1 (M7): S's second calendar, on the same week
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select id, 'Estimate', 'estimate', 'personal', '44444444-4444-4444-4444-444444444444', 60, 60, 120, 30 from clients where name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k, availability_schedules s;

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from contacts) as ka,
       (select id from opportunities) as deal,
       (select id from calendars where slug = 'visit') as visit, (select id from calendars where slug = 'estimate') as estimate,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon,
       null::bigint as b1, null::bigint as b2, null::bigint as b3, null::bigint as old, null::bigint as rec;
grant select, update on fx to authenticated, service_role;

create function pg_temp.at(p_day date, p_time time) returns timestamptz language sql as $$ select (p_day + p_time) at time zone 'America/Chicago' $$;
create function pg_temp.events(p_kind text, p_id bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = p_kind and e.subject_type = 'appointment' and e.subject_id = p_id
$$;

-- ---------------------------------------------------------------- the column grant (C181)

select ok(not has_column_privilege('authenticated', 'public.appointments', 'status', 'UPDATE'), 'members have no UPDATE grant on appointments.status');
select ok(not has_table_privilege('authenticated', 'public.appointments', 'UPDATE'), 'nor on any other column of appointments');
select ok(not has_table_privilege('authenticated', 'public.appointments', 'DELETE'), 'nor a DELETE grant (fix round 1, review I1)');
select ok(not has_table_privilege('authenticated', 'public.appointments', 'INSERT') and not has_column_privilege('authenticated', 'public.appointments', 'title', 'INSERT'),
  'nor an INSERT grant, on the table or a column (fix round 1, EN386 (4))');

-- ---------------------------------------------------------------- booking: staff on their own calendars, Book anyway (EN373)

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
update fx set b1 = appointment_book((select visit from fx), pg_temp.at((select mon from fx), '10:00'), p_contact => (select ka from fx),
                                    p_deal => (select deal from fx));
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '18:00'), p_contact => (select ka from fx))$$,
  'BK014', null, 'outside the person''s hours: BK014, so the screen can ask "Book anyway?"');
select lives_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '18:00'), p_contact => (select ka from fx), p_anyway => true)$$,
  'Book anyway books it');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '10:00'), p_contact => (select ka from fx), p_anyway => true)$$,
  'BK001', 'SLOT_TAKEN', 'a taken time is never booked anyway');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '10:30'), p_contact => (select ka from fx), p_anyway => true)$$,
  'BK001', 'SLOT_TAKEN', 'nor one that overlaps another appointment of the person');
select throws_ok($$select appointment_book((select estimate from fx), pg_temp.at((select mon from fx), '10:00'), p_contact => (select ka from fx), p_anyway => true)$$,
  'BK001', 'SLOT_TAKEN', 'nor a time the person holds on another calendar (fix round 1, M7)');
select lives_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '14:30'), p_contact => (select ka from fx))$$,
  'a time inside the hours between the calendar''s start times books as it is (nothing to confirm)');
select throws_ok($$select appointment_book((select visit from fx), now() + interval '30 minutes', p_contact => (select ka from fx))$$,
  'BK016', null, 'sooner than the notice: BK016');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx) + 35, '10:00'), p_contact => (select ka from fx))$$,
  'BK017', null, 'further ahead than the calendar books: BK017');
select throws_ok($$select appointment_book((select visit from fx), now() - interval '1 hour', p_contact => (select ka from fx), p_anyway => true)$$,
  'BK020', null, 'a time that has passed is never booked, not even anyway');
reset role;
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Holiday', mon + 1, mon + 1 from fx;
update calendars set daily_cap = 1 where slug = 'visit';
set local role authenticated;
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx) + 1, '10:00'), p_contact => (select ka from fx))$$,
  'BK015', null, 'a client closed day: BK015');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '16:00'), p_contact => (select ka from fx))$$,
  'BK018', null, 'a day at its cap: BK018');
select lives_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '16:00'), p_contact => (select ka from fx), p_anyway => true)$$,
  'and booked anyway');
reset role;
update calendars set daily_cap = null where slug = 'visit';
select is((select count(*) from appointments where calendar_id = (select visit from fx)), 4::bigint, 'the refusals wrote nothing: the first booking, two booked anyway and one between the start times');
select is((select array_agg(assigned_user_id) from appointments where starts_at = pg_temp.at((select mon from fx), '18:00')),
  array['44444444-4444-4444-4444-444444444444'::uuid], 'one booked anyway is the calendar''s person''s, as any booking');

set local role service_role;
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '18:00'), p_new => '{"name": "Lee", "phone": "+13125550111"}',
                                           p_booked_via => 'booking_page', p_anyway => true)$$,
  '22023', null, 'the booking page never books anyway');
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '11:30'), p_new => '{"name": "Lee", "phone": "+13125550111"}',
                                           p_booked_via => 'booking_page')$$,
  'BK001', 'SLOT_TAKEN', 'and books only the free starts, with no reasons (unchanged)');
reset role;

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'), p_contact => (select ka from fx))$$,
  'CR007', null, 'staff book only on calendars they are on');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
update fx set b2 = appointment_book((select visit from fx), pg_temp.at((select mon from fx), '12:00'), p_contact => (select ka from fx));
reset role;
select isnt((select b2 from fx), null, 'staff book on their own calendar');

-- ---------------------------------------------------------------- status changes (C181)

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$update appointments set status = 'cancelled' where id = (select b1 from fx)$$, '42501', null, 'a member cannot set a status directly');
select throws_ok($$delete from appointments where id = (select b1 from fx)$$, '42501', null, 'nor delete an appointment, owner or not (review I1)');
select throws_ok($$insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'Visit', now() + interval '1 day', now() + interval '25 hours' from fx$$,
  '42501', null, 'nor insert one: a booking goes through appointment_book (EN386 (4))');
select lives_ok($$select appointment_status_set((select b1 from fx), 'confirmed')$$, 'through the function they can');
select throws_ok($$select appointment_status_set((select b1 from fx), 'cancelled')$$, '22023', null, 'cancelling is appointment_cancel''s (it takes a reason)');
select throws_ok($$select appointment_status_set((select b1 from fx), 'done')$$, '22023', null, 'only the known statuses');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1","role":"authenticated"}';
select throws_ok($$select appointment_status_set((select b1 from fx), 'completed')$$, 'BK006', null, 'an owner without MFA changes no status (fix round 1, M7)');
select throws_ok($$select appointment_notes_set((select b1 from fx), 'x')$$, 'BK006', null, 'nor a note');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
reset role;
select is((select status from appointments where id = (select b1 from fx)), 'confirmed', 'it is confirmed');
select is(pg_temp.events('appointment.confirmed', (select b1 from fx)), 1::bigint, 'and appointment.confirmed is emitted once, as before');

-- the carry: B1 (10:00) is cancelled, the time is booked again (B3), then B1 is set back to booked
set local role authenticated;
select lives_ok($$select appointment_cancel((select b1 from fx), 'Called to cancel')$$, 'B1 is cancelled');
update fx set b3 = appointment_book((select visit from fx), pg_temp.at((select mon from fx), '10:00'), p_contact => (select ka from fx));
select throws_ok($$select appointment_status_set((select b1 from fx), 'booked')$$, 'BK019', null, 'reviving a cancelled appointment over a rebooked time: BK019');
select throws_ok($$select appointment_status_set((select b1 from fx), 'completed')$$, 'BK019', null, 'whatever status it is set to');
reset role;
select is((select status from appointments where id = (select b1 from fx)), 'cancelled', 'it stays cancelled');
set local role authenticated;
select lives_ok($$select appointment_cancel((select b3 from fx))$$, 'and B3 is cancelled');
select lives_ok($$select appointment_status_set((select b1 from fx), 'booked')$$, 'once its time is free again, it can be booked again');
reset role;
select is((select row(status, cancel_reason)::text from appointments where id = (select b1 from fx)), row('booked', null)::text,
  'booked, its cancel reason gone');
select is(pg_temp.events('appointment.booked', (select b1 from fx)), 2::bigint,
  'set on again, it emits appointment.booked again, so its reminders follow (fix round 1, EN386 (2))');
select is((select count(*) from activities where contact_id = (select ka from fx) and body ->> 'text' = 'Appointment "Visit" booked again'), 1::bigint,
  'and its timeline says so');
select is((select count(*) from notifications where user_id = '44444444-4444-4444-4444-444444444444' and text like 'Appointment booked again: Visit, Kim Avery, %'),
  1::bigint, 'and its person is told');
-- fix round 2 (m4): the revival's event says so, so lead scoring counts the booking once; one timeline line per change
select is((select count(*) from private.automation_events e where e.kind = 'appointment.booked' and e.subject_id = (select b1 from fx)
             and e.payload -> 'match' ->> 'again' = 'true'), 1::bigint, 'the revival''s appointment.booked is marked again (fix round 2, m4)');
insert into scoring_rules (client_id, event_kind, points) select a, 'appointment.booked', 10 from fx;
update private.automation_events e set processed_at = now()
where e.kind = 'appointment.booked' and e.subject_type = 'appointment' and e.subject_id = (select b1 from fx) and e.processed_at is null;
select is((select count(*) from score_events where contact_id = (select ka from fx) and event_kind = 'appointment.booked'
             and automation_event_id in (select e.id from private.automation_events e where e.subject_id = (select b1 from fx))), 1::bigint,
  'lead scoring counts the booking once, not again on its revival');
set local role authenticated;
select lives_ok($$select appointment_cancel((select b1 from fx))$$, 'B1 cancelled again');
select lives_ok($$select appointment_status_set((select b1 from fx), 'confirmed')$$, 'and set on again as confirmed');
reset role;
select is((select array_agg(body ->> 'text' order by id) from activities
           where contact_id = (select ka from fx) and body ->> 'text' like 'Appointment "Visit" %' and created_at = now() and body ->> 'text' not like '%cancelled'),
  array['Appointment "Visit" marked confirmed', 'Appointment "Visit" booked again', 'Appointment "Visit" booked again and confirmed'],
  'one timeline line per change: set on again as confirmed is one line');

-- staff: their own calendar's appointments, and those with no calendar and no person (made before calendars)
insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'Old', pg_temp.at(mon, '09:00'), pg_temp.at(mon, '09:30') from fx;
update fx set old = (select id from appointments where title = 'Old');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select appointment_status_set((select b2 from fx), 'completed')$$, 'staff change their own calendar''s appointment');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2","role":"authenticated"}';
select throws_ok($$select appointment_status_set((select b2 from fx), 'no_show')$$, 'BK022', null, 'staff on no calendar cannot change another person''s (BK022, fix round 1 M6)');
select throws_ok($$select appointment_move((select b1 from fx), pg_temp.at((select mon from fx), '13:00'))$$, 'BK022', null, 'nor move one');
select throws_ok($$select appointment_cancel((select b1 from fx))$$, 'BK022', null, 'nor cancel one');
select throws_ok($$delete from appointments where id = (select b1 from fx)$$, '42501', null, 'nor delete one directly (review I1)');
select lives_ok($$select appointment_status_set((select old from fx), 'completed')$$, 'an appointment with no calendar and no person is anyone''s on the client');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select throws_ok($$select appointment_status_set((select b2 from fx), 'no_show')$$, 'BK006', null, 'another agency''s member: not found (no oracle)');

-- ---------------------------------------------------------------- notes

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
select lives_ok($$select appointment_notes_set((select b2 from fx), '  Side gate; dog in the yard.  ')$$, 'staff note their own calendar''s appointment');
select throws_ok($$select appointment_notes_set((select b2 from fx), 'card 4111 1111 1111 1111')$$, 'CR020', null, 'notes pass the sensitive-number guard');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2","role":"authenticated"}';
select throws_ok($$select appointment_notes_set((select b2 from fx), 'x')$$, 'BK022', null, 'not another person''s');
reset role;
select is((select notes from appointments where id = (select b2 from fx)), 'Side gate; dog in the yard.', 'the note is saved, trimmed');

-- ---------------------------------------------------------------- recording a past visit (fix round 1, Ruling EN386 (1))

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2","role":"authenticated"}';
set local role authenticated;
update fx set rec = appointment_record((select a from fx), (select ka from fx), '  Furnace   check ', now() - interval '3 days', 45,
                                       p_deal => (select deal from fx), p_notes => ' Filter changed ');
reset role;
select is((select row(status, assigned_user_id, ends_at - starts_at, opportunity_id, booked_via, calendar_id, notes, title)::text from appointments where id = (select rec from fx)),
  (select row('completed', '55555555-5555-5555-5555-555555555555'::uuid, interval '45 minutes', deal, 'staff', null::bigint, 'Filter changed', 'Furnace check')::text from fx),
  'staff on no calendar record a past visit: completed, theirs, its length and deal, no calendar and no slot checks');
select is((select count(*) from private.automation_events e where e.subject_type = 'appointment' and e.subject_id = (select rec from fx)), 0::bigint,
  'it starts no workflow: no appointment.booked, so no reminders');
select is((select count(*) from activities where contact_id = (select ka from fx) and body ->> 'text' like 'Visit recorded: "Furnace check", %'), 1::bigint,
  'its timeline says so');
select is((select count(*) from audit_log where action = 'appointment.recorded' and object_type = 'appointments' and object_id = (select rec::text from fx)
             and actor_user_id = '55555555-5555-5555-5555-555555555555'), 1::bigint, 'and the audit log names who recorded it');
set local role authenticated;
select throws_ok($$select appointment_record((select a from fx), (select ka from fx), 'Visit', now() + interval '1 hour', 30)$$,
  'BK021', null, 'a time ahead is booked, not recorded');
select throws_ok($$select appointment_record((select a from fx), (select ka from fx), 'Visit', now() - interval '10 minutes', 720)$$,
  'BK021', null, 'nor a visit still going on: it has to have ended (fix round 2, m1)');
select throws_ok($$select appointment_record((select a from fx), (select ka from fx), 'Visit', now() - interval '1 day', 2)$$,
  '22023', null, 'a length of 5 to 720 minutes');
select throws_ok($$select appointment_record((select a from fx), (select ka from fx), 'Card 4111 1111 1111 1111', now() - interval '1 day', 30)$$,
  'CR020', null, 'the title passes the sensitive-number guard');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select throws_ok($$select appointment_record((select a from fx), (select ka from fx), 'Visit', now() - interval '1 day', 30)$$,
  '42501', null, 'another agency''s member cannot record one');
reset role;
select ok(not has_function_privilege('service_role', 'public.appointment_record(bigint, bigint, text, timestamptz, integer, bigint, text)', 'execute')
          and not has_function_privilege('anon', 'public.appointment_record(bigint, bigint, text, timestamptz, integer, bigint, text)', 'execute'),
  'only members record a visit');

select * from finish();
rollback;
