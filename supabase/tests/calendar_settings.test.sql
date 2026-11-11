begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(48);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Settings → Calendars (Task R5a-2): the calendar preferences on clients, deleting a calendar, and the audit log of calendars, services,
-- schedules, special dates and a calendar's people. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S, T = staff of agency 1, assigned to A   O = owner of agency 2
-- Clients A (agency 1) and C (agency 2), back-dated one day (EF10, so the audit trigger writes); a contact on A.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@example.com'),
  ('44444444-4444-4444-4444-444444444444', 'sam@example.com'),
  ('55555555-5555-5555-5555-555555555555', 'tia@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'other@example.com');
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
insert into contacts (client_id, first_name) select id, 'Pat' from clients where name = 'A';
set local engine.bulk = off;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c, (select id from contacts) as ka,
       null::bigint as svc, null::bigint as sched, null::bigint as sched_s, null::bigint as cal, null::bigint as cal_s, null::bigint as ov;
grant select, update on fx to authenticated;
-- the audit rows of client A, newest last
create temp view log as select id, action, object_type, object_id, before, after, actor_user_id from audit_log where client_id = (select a from fx) order by id;
grant select on log to authenticated;

-- ---------------------------------------------------------------- preferences (clients columns)

select is((select row(calendar_timezone, calendar_week_start, calendar_slot_interval_min)::text from clients where id = (select a from fx)),
  row(null::text, 0, 30)::text, 'a client starts with no calendar zone of its own (its own zone), weeks from Sunday and 30-minute steps');
select throws_ok($$update clients set calendar_week_start = 3 where id = (select a from fx)$$, '23514', null, 'a week starts on Sunday or Monday');
select throws_ok($$update clients set calendar_slot_interval_min = 2 where id = (select a from fx)$$, '23514', null, 'a step is 5 to 720 minutes');
select throws_ok($$update clients set calendar_timezone = '' where id = (select a from fx)$$, '23514', null, 'a zone has a name');

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
update clients set calendar_timezone = 'America/Denver', calendar_week_start = 1, calendar_slot_interval_min = 15 where id = (select a from fx);
reset role;
select is((select row(calendar_timezone, calendar_week_start, calendar_slot_interval_min)::text from clients where id = (select a from fx)),
  row('America/Denver', 1, 15)::text, 'an owner changes the calendar preferences');
select is((select count(*) from log where action = 'client.updated' and after ->> 'calendar_week_start' = '1'), 1::bigint, 'and the audit log has it');

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
update clients set calendar_slot_interval_min = 60 where id = (select a from fx);
reset role;
select is((select calendar_slot_interval_min from clients where id = (select a from fx)), 15, 'staff do not change them');

-- ---------------------------------------------------------------- the audit log: services, calendars, schedules, dates, people

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
update fx set svc = service_save((select a from fx), null, '{"name": "Diagnostic visit", "duration_min": 60}');
select is((select row(action, object_type, after ->> 'name', actor_user_id)::text from log where action like 'settings.services.%'),
  row('settings.services.insert', 'services', 'Diagnostic visit', '11111111-1111-1111-1111-111111111111'::uuid)::text,
  'adding a service is in the audit log, with its name and who did it');
select lives_ok($$select service_save((select a from fx), (select svc from fx), '{"name": "Diagnostic visit", "duration_min": 60, "price_cents": 8900}')$$, 'a price is set');
select is((select after ->> 'price_cents' from log where action = 'settings.services.update'), '8900', 'changing it is too');

update fx set sched = schedule_save((select a from fx), null,
  '{"name": "Shop hours", "timezone": "America/Chicago", "rules": [{"weekday": 0, "opens": "10:00", "closes": "14:00"}, {"weekday": 1, "opens": "13:00", "closes": "24:00"}, {"weekday": 1, "opens": "08:00", "closes": "12:00"}]}');
select is((select row(action, object_type, object_id, after ->> 'name', after ->> 'hours')::text from log where action like 'settings.availability_schedules.%'),
  row('settings.availability_schedules.insert', 'availability_schedules', (select sched from fx)::text, 'Shop hours', 'Mon 08:00-12:00, Mon 13:00-24:00, Sun 10:00-14:00')::text,
  'a new schedule is in the audit log with its weekly hours in words, Monday first');
select lives_ok($$select schedule_save((select a from fx), (select sched from fx),
  '{"name": "Shop hours", "timezone": "America/Chicago", "rules": [{"weekday": 0, "opens": "10:00", "closes": "14:00"}, {"weekday": 1, "opens": "13:00", "closes": "24:00"}, {"weekday": 1, "opens": "08:00", "closes": "12:00"}]}')$$,
  'saving the same hours again');
select is((select count(*) from log where action like 'settings.availability_schedules.%'), 1::bigint, 'writes nothing');
select lives_ok($$select schedule_save((select a from fx), (select sched from fx),
  '{"name": "Shop hours", "timezone": "America/Chicago", "rules": [{"weekday": 1, "opens": "09:00", "closes": "17:00"}]}')$$, 'changing only the hours');
select is((select row(before ->> 'hours', after ->> 'hours')::text from log where action = 'settings.availability_schedules.update'),
  row('Mon 08:00-12:00, Mon 13:00-24:00, Sun 10:00-14:00', 'Mon 09:00-17:00')::text, 'is in the audit log, before and after');

update fx set cal = calendar_save((select a from fx), null,
  '{"name": "Diagnostic visit", "slug": "diagnostic-visit", "type": "round_robin", "duration_min": 60}');
select is((select row(action, object_id, after ->> 'name')::text from log where action like 'settings.calendars.%'),
  row('settings.calendars.insert', (select cal from fx)::text, 'Diagnostic visit')::text, 'adding a calendar is in the audit log');
select lives_ok($$select calendar_save((select a from fx), (select cal from fx), '{"name": "Diagnostic visit", "slug": "diagnostic-visit", "type": "round_robin", "duration_min": 60}')$$,
  'saving it unchanged');
select is((select count(*) from log where action like 'settings.calendars.%'), 1::bigint, 'writes nothing');

select lives_ok($$select calendar_members_set((select cal from fx), jsonb_build_array(
                    jsonb_build_object('user_id', '55555555-5555-5555-5555-555555555555', 'schedule_id', (select sched from fx)),
                    jsonb_build_object('user_id', '44444444-4444-4444-4444-444444444444', 'schedule_id', (select sched from fx))))$$, 'two people take its bookings');
select is((select row(action, object_type, object_id, before -> 'people', after -> 'people', after ->> 'name')::text from log where action = 'settings.calendar_members.update'),
  row('settings.calendar_members.update', 'calendars', (select cal from fx)::text, '[]'::jsonb,
      '["44444444-4444-4444-4444-444444444444", "55555555-5555-5555-5555-555555555555"]'::jsonb, 'Diagnostic visit')::text,
  'who takes a calendar''s bookings is in the audit log, by user id (never an email; fix round 1, m2), with the calendar''s name');
select lives_ok($$select calendar_members_set((select cal from fx), jsonb_build_array(
                    jsonb_build_object('user_id', '44444444-4444-4444-4444-444444444444', 'schedule_id', (select sched from fx)),
                    jsonb_build_object('user_id', '55555555-5555-5555-5555-555555555555', 'schedule_id', (select sched from fx))))$$, 'the same people again');
select is((select count(*) from log where action = 'settings.calendar_members.update'), 1::bigint, 'write nothing');

select lives_ok($$select calendar_archive((select cal from fx), true)$$, 'turning it off');
select is((select array_agg(action order by id) from log where object_type = 'calendars' and object_id = (select cal from fx)::text and action <> 'settings.calendar_members.update'),
  array['settings.calendars.insert', 'calendar.turned_off'], 'reads "Turned a calendar off", once, never also as a change');
select lives_ok($$select calendar_archive((select cal from fx), false)$$, 'turning it on');
select is((select after ->> 'name' from log where action = 'calendar.turned_on'), 'Diagnostic visit', 'reads as turned on, with its name');

update fx set ov = override_save((select sched from fx), null, '{"label": "Inventory", "starts_on": "2030-01-08", "ends_on": "2030-01-08", "closed": true}');
select is((select row(action, after ->> 'label')::text from log where action like 'settings.availability_overrides.%'),
  row('settings.availability_overrides.insert', 'Inventory')::text, 'a special date is in the audit log');
reset role;

-- ---------------------------------------------------------------- deleting a calendar

set local engine.bulk = on;
insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'Visit', now() + interval '1 day', now() + interval '1 day 1 hour' from fx;
update appointments set calendar_id = (select cal from fx) where title = 'Visit';
set local engine.bulk = off;

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select calendar_delete((select cal from fx))$$, 'CR007', null, 'staff do not delete a team calendar');
update fx set sched_s = schedule_save((select a from fx), null,
  '{"name": "Sam''s week", "timezone": "America/Chicago", "owner_user_id": "44444444-4444-4444-4444-444444444444", "rules": []}');
update fx set cal_s = calendar_save((select a from fx), null,
  '{"name": "Estimates with Sam", "slug": "sam", "type": "personal", "owner_user_id": "44444444-4444-4444-4444-444444444444"}');
select lives_ok($$select calendar_delete((select cal_s from fx))$$, 'but delete their own personal calendar');
reset role;

set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select calendar_delete((select cal from fx))$$, 'BK002', null, 'another agency''s calendar reads as not found');
reset role;

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select calendar_delete((select cal from fx))$$, 'an owner deletes a calendar');
select is((select count(*) from calendars where id = (select cal from fx)), 0::bigint, 'it is gone');
select is((select count(*) from calendar_members where calendar_id = (select cal from fx)), 0::bigint, 'with its people');
select throws_ok($$select calendar_delete((select cal from fx))$$, 'BK002', null, 'a deleted calendar reads as not found');
reset role;
select is((select calendar_id from appointments where title = 'Visit'), null::bigint, 'its appointments stay, on no calendar');
select is((select row(action, before ->> 'name', actor_user_id)::text from log where action = 'settings.calendars.delete' and object_id = (select cal from fx)::text),
  row('settings.calendars.delete', 'Diagnostic visit', '11111111-1111-1111-1111-111111111111'::uuid)::text, 'deleting it is in the audit log');

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select service_delete((select svc from fx))$$, 'deleting a service');
select lives_ok($$select schedule_delete((select sched from fx))$$, 'and a schedule');
reset role;
select is((select array_agg(action order by action) from log where action in ('settings.services.delete', 'settings.availability_schedules.delete')),
  array['settings.availability_schedules.delete', 'settings.services.delete'], 'are in the audit log');

-- ---------------------------------------------------------------- fix round 1 (review m1, I1)

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
-- m1: a calendar's address, phone number or meeting link is a contact value, never in the audit log
update fx set cal = calendar_save((select a from fx), null,
  '{"name": "Team visit", "slug": "team-visit", "type": "round_robin", "duration_min": 30, "location_kind": "video", "location_text": "https://meet.example.com/j/123?pwd=4567"}');
select is((select array_agg(after ? 'location_text') from log where action = 'settings.calendars.insert' and object_id = (select cal from fx)::text),
  array[false], 'a new calendar is in the audit log without its meeting link');
select lives_ok($$select calendar_save((select a from fx), (select cal from fx),
  '{"name": "Team visit", "slug": "team-visit", "type": "round_robin", "duration_min": 30, "location_kind": "phone", "location_text": "+1 312 555 0100"}')$$,
  'changing where it happens');
select is((select array_agg(before ? 'location_text' or after ? 'location_text') from log where action = 'settings.calendars.update' and object_id = (select cal from fx)::text),
  array[false], 'is in the audit log without the address, number or link, before or after');

-- I1: a schedule is not given to a person while a calendar books someone else on it
update fx set sched = schedule_save((select a from fx), null, '{"name": "Team hours", "timezone": "America/Chicago", "rules": [{"weekday": 1, "opens": "09:00", "closes": "17:00"}]}');
select lives_ok($$select calendar_members_set((select cal from fx), jsonb_build_array(
                    jsonb_build_object('user_id', '55555555-5555-5555-5555-555555555555', 'schedule_id', (select sched from fx)),
                    jsonb_build_object('user_id', '44444444-4444-4444-4444-444444444444', 'schedule_id', (select sched_s from fx))))$$,
  'Tia books on the business''s hours, Sam on his own');
select throws_ok($$select schedule_save((select a from fx), (select sched from fx),
  '{"name": "Team hours", "timezone": "America/Chicago", "owner_user_id": "44444444-4444-4444-4444-444444444444", "rules": []}')$$,
  'BK013', null, 'an owner does not give the business''s hours Tia books on to Sam');
select throws_ok($$select schedule_save((select a from fx), (select sched_s from fx),
  '{"name": "Sam''s week", "timezone": "America/Chicago", "owner_user_id": "55555555-5555-5555-5555-555555555555", "rules": []}')$$,
  'BK013', null, 'nor Sam''s hours, which he books on, to Tia');
select lives_ok($$select schedule_save((select a from fx), (select sched_s from fx), '{"name": "Sam''s week", "timezone": "America/Chicago", "rules": []}')$$,
  'Sam''s hours can become the business''s (anyone books on those)');
select lives_ok($$select schedule_save((select a from fx), (select sched_s from fx),
  '{"name": "Sam''s week", "timezone": "America/Chicago", "owner_user_id": "44444444-4444-4444-4444-444444444444", "rules": []}')$$,
  'and his again, as only he books on them');
reset role;
-- a member left on someone else's hours from before this rule (written here as the superuser) does not stop a save that keeps the owner
update calendar_members set schedule_id = (select sched_s from fx) where calendar_id = (select cal from fx) and user_id = '55555555-5555-5555-5555-555555555555';
set local role authenticated;
select lives_ok($$select schedule_save((select a from fx), (select sched_s from fx),
  '{"name": "Sam''s week", "timezone": "America/Chicago", "owner_user_id": "44444444-4444-4444-4444-444444444444", "rules": [{"weekday": 2, "opens": "08:00", "closes": "12:00"}]}')$$,
  'a save that keeps the owner still works');
reset role;

select * from finish();
rollback;
