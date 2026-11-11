begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(55);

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

-- Calendars, services and availability (Task R5a-1): the tables, who reads and who writes them, the appointments columns, and the
-- calendar module made core. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S, T = staff of agency 1, assigned to A   X = staff of agency 1, not assigned   O = owner of agency 2
-- Clients A and B (agency 1) and C (agency 2), back-dated one day (EF10); a contact on A.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'),
  ('33333333-3333-3333-3333-333333333333');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.id::uuid from clients c, (values ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555')) u (id)
  where c.name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, 'Pat' from clients where name = 'A';
set local engine.bulk = off;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b, (select id from clients where name = 'C') as c,
       (select id from contacts) as ka,
       null::bigint as svc, null::bigint as sched_s, null::bigint as sched_biz, null::bigint as cal_s, null::bigint as cal_team, null::bigint as ov;
grant select, update on fx to authenticated;

select has_table('public', t, t || ' exists') from unnest(array['calendars', 'calendar_members', 'availability_schedules', 'availability_rules',
                                                                 'availability_overrides', 'services']) t;

-- ---------------------------------------------------------------- owners and admins

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
update fx set svc = service_save((select a from fx), null, '{"name": "Diagnostic visit", "duration_min": 60}');
select is((select row(name, duration_min, price_cents, active)::text from services where id = (select svc from fx)),
  row('Diagnostic visit', 60, null, true)::text, 'an owner adds a service (no price until one is set)');
select lives_ok($$select service_save((select a from fx), (select svc from fx), '{"name": "Diagnostic visit", "duration_min": 60, "price_cents": 8900}')$$,
  'and sets its price');
update fx set sched_biz = schedule_save((select a from fx), null,
  '{"name": "Shop hours", "timezone": "America/Chicago", "rules": [{"weekday": 1, "opens": "08:00", "closes": "12:00"}, {"weekday": 1, "opens": "13:00", "closes": "24:00"}]}');
select is((select count(*) from availability_rules where schedule_id = (select sched_biz from fx)), 2::bigint, 'an owner saves the business''s schedule');
select throws_ok($$select schedule_save((select a from fx), null, '{"name": "x", "timezone": "America/Chicago", "rules": [{"weekday": 1, "opens": "08:00", "closes": "12:00"}, {"weekday": 1, "opens": "11:00", "closes": "13:00"}]}')$$,
  'BK009', null, 'ranges of one day never overlap');
select throws_ok($$select schedule_save((select a from fx), null, '{"name": "x", "timezone": "America/Chicago", "rules": [{"weekday": 1, "opens": "08:00", "closes": "12:00"}, {"weekday": 1, "opens": "08:00", "closes": "12:00"}]}')$$,
  'BK009', null, 'the same range twice overlaps');
select throws_ok($$select schedule_save((select a from fx), null, '{"name": "x", "timezone": "America/Chicago", "rules": [{"weekday": 1, "opens": "12:00", "closes": "08:00"}]}')$$,
  'BK009', null, 'a range closes after it opens');
select throws_ok($$select schedule_save((select a from fx), null, '{"name": "x", "timezone": "Mars/Base", "rules": []}')$$,
  '22023', null, 'a real time zone');
update fx set cal_team = calendar_save((select a from fx), null,
  '{"name": "Diagnostic visit", "slug": "diagnostic-visit", "type": "round_robin", "duration_min": 60, "location_kind": "customer_address"}');
select is((select row(type, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind, active, color)::text from calendars where id = (select cal_team from fx)),
  row('round_robin', 60, 30, 120, 60, 'customer_address', true, 'blue')::text, 'an owner makes a calendar; what it leaves out takes the defaults');
select throws_ok($$select calendar_save((select a from fx), null, '{"name": "Again", "slug": "diagnostic-visit", "type": "round_robin"}')$$,
  '23505', null, 'a link name (slug) is used once per client');
select throws_ok($$select calendar_save((select a from fx), null, '{"name": "Bad", "slug": "Not a slug", "type": "round_robin"}')$$,
  '23514', null, 'a slug is lower-case words and dashes');
select throws_ok($$select calendar_save((select a from fx), null, '{"name": "P", "slug": "p", "type": "personal"}')$$,
  'BK007', null, 'a personal calendar names its person');
select throws_ok($$select calendar_members_set((select cal_team from fx), jsonb_build_array(jsonb_build_object('user_id', '66666666-6666-6666-6666-666666666666', 'schedule_id', (select sched_biz from fx))))$$,
  'CR038', null, 'a member works on the client');
select lives_ok($$select calendar_members_set((select cal_team from fx), jsonb_build_array(
                    jsonb_build_object('user_id', '44444444-4444-4444-4444-444444444444', 'schedule_id', (select sched_biz from fx), 'priority', 2),
                    jsonb_build_object('user_id', '55555555-5555-5555-5555-555555555555', 'schedule_id', (select sched_biz from fx))))$$,
  'an owner sets the team on the business''s schedule');
select is((select count(*) from calendar_members where calendar_id = (select cal_team from fx)), 2::bigint, 'two members');
select lives_ok($$select calendar_archive((select cal_team from fx), true)$$, 'an owner turns a calendar off');
select is((select active from calendars where id = (select cal_team from fx)), false, 'it is off');
reset role;

-- ---------------------------------------------------------------- staff: their own only

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from calendars), 1::bigint, 'assigned staff read the client''s calendars');
select is((select count(*) from calendar_members), 2::bigint, 'and their members');
select throws_ok($$insert into services (client_id, name, duration_min) values ((select a from fx), 'x', 30)$$, '42501', null,
  'members never write the tables directly');
select throws_ok($$select service_save((select a from fx), null, '{"name": "Mine", "duration_min": 30}')$$, 'CR007', null, 'staff do not change services');
select throws_ok($$select calendar_save((select a from fx), (select cal_team from fx), '{"name": "Renamed", "slug": "diagnostic-visit", "type": "round_robin"}')$$,
  'CR007', null, 'nor a team calendar');
select throws_ok($$select schedule_save((select a from fx), (select sched_biz from fx), '{"name": "Mine", "timezone": "America/Chicago", "rules": []}')$$,
  'CR007', null, 'nor the business''s schedule');
update fx set sched_s = schedule_save((select a from fx), null,
  '{"name": "My week", "timezone": "America/Chicago", "owner_user_id": "44444444-4444-4444-4444-444444444444", "rules": [{"weekday": 2, "opens": "09:00", "closes": "17:00"}]}');
update fx set cal_s = calendar_save((select a from fx), null,
  '{"name": "Estimates with Sam", "slug": "sam", "type": "personal", "owner_user_id": "44444444-4444-4444-4444-444444444444", "duration_min": 45}');
select ok((select sched_s is not null and cal_s is not null from fx), 'staff make a schedule and a personal calendar of their own');
select throws_ok($$select calendar_save((select a from fx), null, '{"name": "Theirs", "slug": "theirs", "type": "personal", "owner_user_id": "55555555-5555-5555-5555-555555555555"}')$$,
  'CR007', null, 'but not someone else''s');
select throws_ok($$select calendar_members_set((select cal_s from fx), jsonb_build_array(jsonb_build_object('user_id', '44444444-4444-4444-4444-444444444444', 'schedule_id', (select sched_biz from fx) + 1000)))$$,
  'BK012', null, 'a member books on a schedule of theirs or of the business');
select throws_ok($$select calendar_members_set((select cal_s from fx), jsonb_build_array(jsonb_build_object('user_id', '55555555-5555-5555-5555-555555555555', 'schedule_id', (select sched_biz from fx))))$$,
  'BK007', null, 'a personal calendar has its person only');
select lives_ok($$select calendar_members_set((select cal_s from fx), jsonb_build_array(jsonb_build_object('user_id', '44444444-4444-4444-4444-444444444444', 'schedule_id', (select sched_s from fx))))$$,
  'staff put themselves on their calendar with their own week');
update fx set ov = override_save((select sched_s from fx), null, '{"label": "Dentist", "starts_on": "2030-01-08", "ends_on": "2030-01-08", "closed": true}');
select ok((select ov is not null from fx), 'staff add an override to their own schedule');
select throws_ok($$select override_save((select sched_s from fx), null, '{"starts_on": "2030-01-08", "ends_on": "2030-01-08", "closed": true, "opens": "09:00", "closes": "10:00"}')$$,
  '23514', null, 'a closed override has no hours');
select throws_ok($$select override_save((select sched_biz from fx), null, '{"starts_on": "2030-01-08", "ends_on": "2030-01-08", "closed": true}')$$,
  'CR007', null, 'not to the business''s schedule');
select throws_ok($$select schedule_delete((select sched_s from fx))$$, 'BK011', null, 'a schedule a calendar books on is kept');
reset role;

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select override_delete((select ov from fx))$$, 'CR007', null, 'another staff member cannot remove it');
select throws_ok($$select calendar_archive((select cal_s from fx), true)$$, 'CR007', null, 'nor turn off their calendar');
reset role;

-- ---------------------------------------------------------------- no oracle

set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from calendars) + (select count(*) from services) + (select count(*) from availability_schedules)
          + (select count(*) from availability_rules) + (select count(*) from availability_overrides) + (select count(*) from calendar_members),
  0::bigint, 'another agency reads none of it');
select throws_ok($$select calendar_archive((select cal_s from fx), true)$$, 'BK002', null, 'another agency''s calendar reads as not found');
select throws_ok($$select service_delete((select svc from fx))$$, 'BK010', null, 'and its service');
select throws_ok($$select override_delete((select ov from fx))$$, 'BK010', null, 'and its override');
select throws_ok($$select service_save((select a from fx), null, '{"name": "x", "duration_min": 30}')$$, '42501', null,
  'a client it does not reach is refused as every function refuses one');
select throws_ok($$select calendar_save((select c from fx), (select cal_s from fx), '{"name": "x", "slug": "x", "type": "round_robin"}')$$,
  'BK002', null, 'its own client with another client''s calendar id: not found');
reset role;

-- ---------------------------------------------------------------- appointments: new columns, guards

set local engine.bulk = on;
insert into appointments (client_id, contact_id, title, starts_at, ends_at, source, external_id)
  select a, ka, 'From Google', now() + interval '1 day', now() + interval '1 day 1 hour', 'google', 'g-1' from fx;
insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'By hand', now() + interval '1 day', now() + interval '1 day 1 hour' from fx;
set local engine.bulk = off;
select is((select array_agg(booked_via order by title) from appointments where client_id = (select a from fx)), array['staff', 'google'],
  'booked_via follows the provider; one made by hand is staff');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
-- review m4: members write only the form's columns and the status; a calendar booking goes through the functions
select throws_ok($$update appointments set assigned_user_id = '44444444-4444-4444-4444-444444444444', calendar_id = (select cal_s from fx) where title = 'By hand'$$,
  '42501', null, 'members never set an appointment''s person or calendar directly');
select throws_ok($$update appointments set booked_via = 'booking_page' where title = 'By hand'$$, '42501', null, 'nor how it was booked');
select throws_ok($$insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id) select a, ka, 'x', now(), now() + interval '1 hour', cal_s from fx$$,
  '42501', null, 'nor book on a calendar by insert');
select throws_ok($$insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'Form', now() + interval '2 days', now() + interval '2 days 1 hour' from fx$$,
  '42501', null, 'nor insert one at all: the old form is gone (R5a-3 fix round 1, EN386 (4))');
select lives_ok($$select appointment_status_set((select id from appointments where title = 'By hand'), 'confirmed')$$, 'marking how it went goes through appointment_status_set (R5a-3)');
reset role;
select throws_ok($$update appointments set notes = 'card 4111 1111 1111 1111' where title = 'By hand'$$,
  'CR020', null, 'notes pass the sensitive-number guard');

-- ---------------------------------------------------------------- the calendar module is core (EN368 #5)

select ok(private.client_has_module((select b from fx), 'calendar'), 'every client has the calendar module, plan or no plan');
select ok((select 'calendar' = any (modules) from client_entitlements(array[(select b from fx)])), 'its entitlements list it');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select client_plan_set((select b from fx), 'growth', array['calendar'], null, false)$$, '22023', null, 'it is never an add-on');
reset role;

select * from finish();
rollback;
