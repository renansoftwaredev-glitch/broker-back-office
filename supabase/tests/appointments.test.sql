begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(47);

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

-- Appointments (engine Task 22). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S = staff of agency 1, assigned to A   O = owner of agency 2 (an outsider to A and B)
-- Clients A and B (agency 1) and C (agency 2), back-dated one day (EF10); a contact per client (ka has ka@example.test), a deal on A, and a
-- connected Google connection on A with a sync cursor.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, 'k' || lower(name), 'K' || lower(name) || '@Example.test' from clients;
set local engine.bulk = off;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
set local engine.bulk = on;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'Kitchen' from pipeline_stages s;
set local engine.bulk = off;
insert into connections (client_id, provider, status, poll_cursor) select id, 'google', 'connected', '{"s":"sync-1"}' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b, (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ka,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'B') as kb,
       (select id from opportunities) as deal,
       null::bigint as ap, null::bigint as g1;
grant select, update on fx to authenticated, service_role;

-- The events of one appointment, of one kind
create function pg_temp.events(p_kind text, p_id bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = p_kind and e.subject_type = 'appointment' and e.subject_id = p_id
$$;
create function pg_temp.at(p_hours int) returns timestamptz language sql as $$ select date_trunc('hour', now()) + make_interval(hours => p_hours) $$;

-- ---------------------------------------------------------------- the table

select has_table('public', 'appointments', 'appointments exists');
select ok((select relrowsecurity from pg_class where oid = 'public.appointments'::regclass), 'row-level security is on');
select throws_ok(
  $$insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'Visit', pg_temp.at(24), pg_temp.at(24) from fx$$,
  '23514', null, 'an appointment ends after it starts');
select throws_ok(
  $$insert into appointments (client_id, contact_id, title, starts_at, ends_at, status) select a, ka, 'Visit', pg_temp.at(24), pg_temp.at(25), 'tentative' from fx$$,
  '23514', null, 'the status is one of the five');
select throws_ok(
  $$insert into appointments (client_id, contact_id, title, starts_at, ends_at, source) select a, ka, 'Visit', pg_temp.at(24), pg_temp.at(25), 'outlook' from fx$$,
  '23514', null, 'the source is one of the listed providers');
select throws_ok(
  $$insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, kb, 'Visit', pg_temp.at(24), pg_temp.at(25) from fx$$,
  '23503', null, 'the contact is of the same client');
select throws_ok(
  $$insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'Card 4111 1111 1111 1111', pg_temp.at(24), pg_temp.at(25) from fx$$,
  'CR020', null, 'a title never holds a card number');
insert into appointments (client_id, contact_id, title, starts_at, ends_at, source, external_id) select a, ka, 'Imported', pg_temp.at(48), pg_temp.at(49), 'google', 'ev-1' from fx;
select throws_ok(
  $$insert into appointments (client_id, contact_id, title, starts_at, ends_at, source, external_id) select a, ka, 'Again', pg_temp.at(48), pg_temp.at(49), 'google', 'ev-1' from fx$$,
  '23505', null, 'one appointment per client, source and outside id');
select is((select status || '/' || source from appointments where external_id = 'ev-1'), 'booked/google', 'a new appointment is booked');

-- ---------------------------------------------------------------- members: owner, staff, outsider

-- members book through appointment_book (R5a-1); this one is written as the old form wrote it, by the superuser here (R5a-3 fix round 1)
with x as (insert into appointments (client_id, contact_id, opportunity_id, title, starts_at, ends_at)
           select a, ka, deal, 'Estimate', pg_temp.at(24), pg_temp.at(25) from fx returning id)
update fx set ap = (select id from x);
set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok(
  $$insert into appointments (client_id, contact_id, opportunity_id, title, starts_at, ends_at) select a, ka, deal, 'Estimate', pg_temp.at(24), pg_temp.at(25) from fx$$,
  '42501', null, 'staff of A do not insert an appointment directly (R5a-3 fix round 1, EN386 (4))');
select is((select count(*) from appointments), 2::bigint, 'staff of A see A''s appointments');
select lives_ok($$select appointment_status_set((select ap from fx), 'confirmed')$$, 'staff of A change one (through appointment_status_set, R5a-3)');
select throws_ok(
  $$insert into appointments (client_id, contact_id, title, starts_at, ends_at) select b, kb, 'Visit', pg_temp.at(24), pg_temp.at(25) from fx$$,
  '42501', null, 'staff cannot book on a client they are not assigned');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
select is((select count(*) from appointments), 0::bigint, 'an outsider sees none');
select throws_ok($$update appointments set status = 'cancelled'$$, '42501', null, 'an outsider changes none'); -- no member updates a row directly (R5a-3, C181)
select throws_ok($$delete from appointments$$, '42501', null, 'an outsider deletes none'); -- no member deletes directly (R5a-3 fix round 1, I1)
select throws_ok(
  $$insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'Visit', pg_temp.at(24), pg_temp.at(25) from fx$$,
  '42501', null, 'an outsider cannot book on A');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select is((select count(*) from appointments), 0::bigint, 'an owner without MFA sees none');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select is((select count(*) from appointments), 2::bigint, 'the owner sees A''s appointments');
select throws_ok($$delete from appointments where external_id = 'ev-1'$$, '42501', null, 'nor the owner: an appointment is cancelled, never deleted (R5a-3 fix round 1, I1)');
reset role;

-- ---------------------------------------------------------------- the events: one per change

select is(pg_temp.events('appointment.booked', (select ap from fx)), 1::bigint, 'a booking emits appointment.booked once');
select is((select contact_id from private.automation_events where kind = 'appointment.booked' and subject_id = (select ap from fx)), (select ka from fx),
  'the event names the appointment''s contact');
select is(pg_temp.events('appointment.confirmed', (select ap from fx)), 1::bigint, 'confirming emits appointment.confirmed once');
update appointments set title = 'Estimate (kitchen)' where id = (select ap from fx);
select is((select count(*) from private.automation_events where subject_type = 'appointment' and subject_id = (select ap from fx)), 2::bigint,
  'a new title emits nothing');
update appointments set starts_at = pg_temp.at(30), ends_at = pg_temp.at(31) where id = (select ap from fx);
select is(pg_temp.events('appointment.changed', (select ap from fx)), 1::bigint, 'a new start emits appointment.changed once');
update appointments set starts_at = pg_temp.at(30) where id = (select ap from fx);
select is(pg_temp.events('appointment.changed', (select ap from fx)), 1::bigint, 'the same start again emits nothing');
update appointments set status = 'no_show' where id = (select ap from fx);
update appointments set status = 'no_show' where id = (select ap from fx);
select is(pg_temp.events('appointment.no_show', (select ap from fx)), 1::bigint, 'a no-show emits appointment.no_show once');
update appointments set status = 'completed' where id = (select ap from fx);
select is(pg_temp.events('appointment.completed', (select ap from fx)), 1::bigint, 'completing emits appointment.completed once');
update appointments set status = 'cancelled' where id = (select ap from fx);
select is(pg_temp.events('appointment.cancelled', (select ap from fx)), 1::bigint, 'cancelling emits appointment.cancelled once');
select is((select count(*) from private.automation_events where subject_type = 'appointment' and subject_id = (select ap from fx)), 6::bigint,
  'six events in all, one per change');
select is(
  (select array_agg(body ->> 'text' order by id) from activities where contact_id = (select ka from fx) and type = 'system'),
  array['Appointment "Estimate" marked confirmed', 'Appointment "Estimate (kitchen)" marked no-show', 'Appointment "Estimate (kitchen)" marked completed',
        'Appointment "Estimate (kitchen)" marked cancelled'],
  'each status change shows on the timeline, once');
select is((select count(*) from activities where contact_id = (select ka from fx) and opportunity_id = (select deal from fx)), 4::bigint,
  'on the deal''s timeline too');
set local engine.bulk = on;
insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, ka, 'Quiet', pg_temp.at(24), pg_temp.at(25) from fx;
set local engine.bulk = off;
select is((select count(*) from private.automation_events e join appointments x on x.id = e.subject_id where e.subject_type = 'appointment' and x.title = 'Quiet'),
  0::bigint, 'an import (engine.bulk) emits nothing');

-- ---------------------------------------------------------------- the calendar sync (service role)

select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
   where p.proname in ('engine_appointments_sync', 'engine_calendar_contacts')
     and has_function_privilege('authenticated', p.oid, 'execute')),
  null, 'members call neither sync function');
select ok(has_function_privilege('service_role', 'public.engine_appointments_sync(bigint, jsonb, boolean)', 'execute')
          and has_function_privilege('service_role', 'public.engine_calendar_contacts(bigint, text[])', 'execute'), 'the engine calls both');
select is((select array_agg(contact_id) from engine_calendar_contacts((select a from fx), array['ka@example.test', 'kb@example.test', 'nobody@example.test'])),
  array[(select ka from fx)], 'attendees match a contact of the client by address, whatever the case');

set local role service_role;
select is(engine_appointments_sync((select a from fx), jsonb_build_array(
  jsonb_build_object('external_id', 'g-1', 'contact_id', (select ka from fx), 'title', 'Fitting', 'starts_at', pg_temp.at(50), 'ends_at', pg_temp.at(51), 'cancelled', false),
  jsonb_build_object('external_id', 'g-unknown', 'cancelled', true)), true), 1, 'a full sync records the new booking and ignores a cancellation it never saw');
reset role;
update fx set g1 = (select id from appointments where external_id = 'g-1');
select is((select source || '/' || status || '/' || title from appointments where id = (select g1 from fx)), 'google/booked/Fitting', 'it is a Google booking');
select is(pg_temp.events('appointment.booked', (select g1 from fx)), 0::bigint, 'a quiet sync starts no workflow');
set local role service_role;
select is(engine_appointments_sync((select a from fx), jsonb_build_array(
  jsonb_build_object('external_id', 'g-1', 'contact_id', (select ka from fx), 'title', 'Fitting', 'starts_at', pg_temp.at(52), 'ends_at', pg_temp.at(53), 'cancelled', false)), false),
  1, 'an incremental sync moves it');
reset role;
select is((select starts_at from appointments where id = (select g1 from fx)), pg_temp.at(52), 'the start moved');
select is(pg_temp.events('appointment.changed', (select g1 from fx)), 1::bigint, 'and the move emits appointment.changed');
update appointments set status = 'completed' where id = (select g1 from fx);
set local role service_role;
select engine_appointments_sync((select a from fx), jsonb_build_array(jsonb_build_object('external_id', 'g-1', 'cancelled', true)), false);
select engine_appointments_sync((select a from fx), jsonb_build_array(
  jsonb_build_object('appointment_id', (select ap from fx), 'external_id', 'trc1a1', 'title', 'From Google', 'starts_at', pg_temp.at(60), 'ends_at', pg_temp.at(61), 'cancelled', false)), false);
reset role;
select is((select status from appointments where id = (select g1 from fx)), 'completed', 'a poll never moves a status backwards');
select is((select title || '/' || status from appointments where id = (select ap from fx)), 'From Google/cancelled',
  'an event made by Trifecta updates its own appointment by id and keeps its status');
set local role service_role;
select is(engine_appointments_sync((select b from fx), jsonb_build_array(
  jsonb_build_object('appointment_id', (select ap from fx), 'external_id', 'trc1a1', 'title', 'Other client', 'starts_at', pg_temp.at(60), 'ends_at', pg_temp.at(61), 'cancelled', false)), false),
  0, 'another client''s appointment is never touched');
reset role;

-- ---------------------------------------------------------------- a restore starts the calendar again from a full sync (EN104)

update clients set deleted_at = now(), deleted_from_status = status, status = 'archived' where id = (select a from fx);
select is((select poll_cursor from connections where client_id = (select a from fx)), '{"s":"sync-1"}', 'a delete keeps the cursor');
update clients set status = deleted_from_status, deleted_at = null, deleted_from_status = null where id = (select a from fx);
select is((select poll_cursor from connections where client_id = (select a from fx)), null, 'a restore clears it, so the next poll is a quiet full sync');

select * from finish();
rollback;
