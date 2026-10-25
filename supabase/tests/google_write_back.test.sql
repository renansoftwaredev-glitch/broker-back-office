begin;
create extension if not exists pgtap with schema extensions;
select plan(49);

-- Self-contained, as google_busy.test.sql: the guard refuses to run outside this file's transaction, then every agency goes (and comes
-- back at the rollback).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R5b-4: app bookings written to Google Calendar. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1 (m@a.test, "Mia Owner")   S = staff of agency 1 on client A (s@a.test, "Sam Staff")   D = owner of the demo agency
-- Clients (America/Chicago): A (Google connected with calendar.events, account M@A.test: M's own), B (no Google), N (Google without
-- calendar.events), all agency 1; Z (the demo agency, Google connected with calendar.events). A contact "Pat" on each. A personal calendar
-- "cal" on each (M's; D's on Z), and "scal" on A (S's), Mon to Fri 9 to 5, 60 minutes every 30, no notice. mon: the Monday 7 to 13 days ahead.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'm@a.test', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 's@a.test', '{"full_name": "Sam Staff"}'),
  ('33333333-3333-3333-3333-333333333333', 'd@z.test', '{}');
insert into agencies (name, is_demo) values ('agency-1', false), ('demo', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('demo', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone)
  select a.id, v.c, 'America/Chicago'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-1', 'N'), ('demo', 'Z')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone, email) select id, 'Pat', '+15550100', 'pat@example.test' from clients;
set local engine.bulk = off;
insert into connections (client_id, provider, status, scopes, account_ref)
  select c.id, 'google', 'connected', v.s, v.r
  from clients c join (values
    ('A', array['https://www.googleapis.com/auth/calendar.events'], 'M@A.test'),
    ('N', array['https://www.googleapis.com/auth/gmail.send'], 'm@a.test'),
    ('Z', array['https://www.googleapis.com/auth/calendar.events'], 'd@z.test')) v (n, s, r) on v.n = c.name;

insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select c.id, case when c.name = 'Z' then '33333333-3333-3333-3333-333333333333' else '11111111-1111-1111-1111-111111111111' end::uuid,
         'week', 'America/Chicago' from clients c
  union all select c.id, '44444444-4444-4444-4444-444444444444', 'staff week', 'America/Chicago' from clients c where c.name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select s.client_id, case when s.name = 'week' then 'Visit' else 'Staff visit' end, case when s.name = 'week' then 'cal' else 'scal' end,
         'personal', s.owner_user_id, 60, 30, 0, 365
  from availability_schedules s;
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, k.owner_user_id, s.id
  from calendars k join availability_schedules s on s.client_id = k.client_id and s.owner_user_id = k.owner_user_id;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from clients where name = 'N') as n, (select id from clients where name = 'Z') as z,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon;
create temp table booked (k text primary key, id bigint);
grant select on fx to authenticated, service_role;
grant select, insert on booked to authenticated, service_role;

create function pg_temp.at(p_hour int) returns timestamptz language sql as $$
  select ((select mon from fx) + make_time(p_hour, 0, 0)) at time zone 'America/Chicago'
$$;
create function pg_temp.cal(p_client bigint, p_slug text) returns bigint language sql as $$
  select id from calendars where client_id = p_client and slug = p_slug
$$;
create function pg_temp.pat(p_client bigint) returns bigint language sql as $$ select id from contacts where client_id = p_client $$;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from booked where k = p_k $$;
create function pg_temp.job(p_k text) returns record language sql as $$
  select (j.gen, j.locked_until is null) from private.google_event_jobs j where j.appointment_id = (select id from booked where k = p_k)
$$;
create function pg_temp.sync(p_k text) returns text language sql as $$
  select concat_ws(' ', a.google_sync, a.google_sync_code) from appointments a where a.id = (select id from booked where k = p_k)
$$;
grant execute on function pg_temp.at(int), pg_temp.cal(bigint, text), pg_temp.pat(bigint), pg_temp.id(text) to authenticated, service_role;

-- ---------------------------------------------------------------- the enqueue on book

-- M books their own calendar on A, in the app
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
insert into booked select 'own', appointment_book(pg_temp.cal((select a from fx), 'cal'), pg_temp.at(10), pg_temp.pat((select a from fx)));
reset role;
select is(pg_temp.sync('own'), 'pending', 'a booking in the app waits for Google');
select is(pg_temp.job('own')::text, '(1,t)', 'and its job is queued, due now');

-- the booking page books S's calendar on A for a new booker
set local role service_role;
insert into booked select 'page', appointment_book(pg_temp.cal((select a from fx), 'scal'), pg_temp.at(10), p_new => '{"name": "Lee Page", "email": "lee@example.test"}',
                                                   p_booked_via => 'booking_page');
reset role;
select is(pg_temp.sync('page'), 'pending', 'a booking from the booking page waits for Google too');

-- no Google, Google without calendar.events, a demo agency: nothing queued, and the appointment says why
insert into booked select 'b', appointment_book(pg_temp.cal((select b from fx), 'cal'), pg_temp.at(10), pg_temp.pat((select b from fx)));
insert into booked select 'n', appointment_book(pg_temp.cal((select n from fx), 'cal'), pg_temp.at(10), pg_temp.pat((select n from fx)));
insert into booked select 'z', appointment_book(pg_temp.cal((select z from fx), 'cal'), pg_temp.at(10), pg_temp.pat((select z from fx)));
select is(pg_temp.sync('b'), 'off NO_GOOGLE', 'no Google connection: off');
select is(pg_temp.sync('n'), 'off NO_SCOPE', 'Google without calendar access: off');
select is(pg_temp.sync('z'), 'off DEMO', 'a demo agency: off, never Google');
select is((select count(*) from private.google_event_jobs j join booked b on b.id = j.appointment_id where b.k in ('b', 'n', 'z')), 0::bigint,
  'none of them is queued');

-- a visit recorded after it happened (appointment_record, status completed) is not a booking: never written
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
insert into booked select 'recorded', appointment_record((select a from fx), pg_temp.pat((select a from fx)), 'Walk-in', now() - interval '3 hours', 60);
reset role;
select is(concat(pg_temp.sync('recorded'), '/', pg_temp.job('recorded')::text), '/', 'a recorded visit is never written to Google');

-- an appointment that came from Google is Google's already
insert into appointments (client_id, contact_id, title, starts_at, ends_at, source, external_id)
  select a, pg_temp.pat(a), 'From Google', pg_temp.at(15), pg_temp.at(16), 'google', 'abc123' from fx;
select is((select concat(a.google_sync, '/', (select count(*) from private.google_event_jobs j where j.appointment_id = a.id))
           from appointments a where a.external_id = 'abc123'), '/0', 'an appointment from Google is never written back');

-- ---------------------------------------------------------------- the claim

set local role service_role;
create temp table claim1 as select * from google_events_claim(10);
reset role;
select is((select count(*) from claim1), 2::bigint, 'the claim takes both of A''s jobs');
select is((select (service, first_name, person, own, invite, person_email, time_zone, status, event_id, tries)::text from claim1 where appointment_id = pg_temp.id('own')),
  '(Visit,Pat,"Mia Owner",t,f,,America/Chicago,booked,,1)', 'M''s booking: the service, the contact''s first name, the person, and it is the connected account''s own');
select is((select (first_name, person, own, person_email)::text from claim1 where appointment_id = pg_temp.id('page')),
  '(Lee,"Sam Staff",f,)', 'S''s booking: someone else''s, and no address while the invite is off');
select is((select count(*) from claim1 where client_id <> (select a from fx)), 0::bigint, 'only client A''s');
set local role service_role;
select is((select count(*) from google_events_claim(10)), 0::bigint, 'a job under its lease is not claimed again');
reset role;

-- ---------------------------------------------------------------- done

set local role service_role;
select is(google_event_done((select a from fx), pg_temp.id('own'), (select locked_until from claim1 where appointment_id = pg_temp.id('own')),
                            1, 'synced', 'trb' || (select a from fx) || 'a' || pg_temp.id('own')), true, 'done under the lease');
select is(google_event_done((select a from fx), pg_temp.id('page'), now(), 1, 'synced', null), false, 'done under another lease does nothing');
select is(google_event_done((select b from fx), pg_temp.id('page'), (select locked_until from claim1 where appointment_id = pg_temp.id('page')), 1, 'synced', null),
  false, 'done for another client does nothing');
reset role;
select is((select (google_sync, google_event_id = 'trb' || client_id || 'a' || id, google_synced_at is not null, google_sync_code)::text from appointments where id = pg_temp.id('own')),
  '(synced,t,t,)', 'synced: the event id and the time are kept');
select is(pg_temp.job('own')::text, null, 'and the job is gone');

-- ---------------------------------------------------------------- move, status, cancel

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select appointment_move(pg_temp.id('own'), pg_temp.at(11));
reset role;
select is(pg_temp.sync('own'), 'pending', 'a move waits for Google');
select is(pg_temp.job('own')::text, '(1,t)', 'and queues the change');
set local role authenticated;
select appointment_status_set(pg_temp.id('own'), 'confirmed');
reset role;
select is(pg_temp.job('own')::text, '(1,t)', 'confirmed changes nothing in Google: the job is as it was');
update private.google_event_jobs set locked_until = now() + interval '1 minute' where appointment_id = pg_temp.id('own');
set local role service_role;
select google_event_done((select a from fx), pg_temp.id('own'), now() + interval '1 minute', 1, 'synced', 'trb' || (select a from fx) || 'a' || pg_temp.id('own'));
reset role;
set local role authenticated;
select appointment_cancel(pg_temp.id('own'), 'sick');
reset role;
select is(pg_temp.job('own')::text, '(1,t)', 'a cancel of an event in Google queues its removal');
select is((select google_event_id is not null from appointments where id = pg_temp.id('own')), true, 'the id stays until Google has removed it');
select appointment_cancel(pg_temp.id('b'));
select is((select count(*) from private.google_event_jobs where appointment_id = pg_temp.id('b')), 0::bigint,
  'a cancel with nothing in Google and nothing on its way: nothing queued');

-- ---------------------------------------------------------------- a change while the job runs; retry; failed

update private.google_event_jobs set locked_until = now() - interval '1 second' where appointment_id = pg_temp.id('page');
set local role service_role;
create temp table claim2 as select * from google_events_claim(10);
reset role;
select is((select count(*) from claim2 where appointment_id = pg_temp.id('page')), 1::bigint, 'a job whose lease ran out is claimed again');
update appointments set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = pg_temp.id('page');
select is(pg_temp.job('page')::text, '(2,f)', 'moved while it runs: the job is marked again and keeps its lease');
set local role service_role;
select is(google_event_done((select a from fx), pg_temp.id('page'), (select locked_until from claim2 where appointment_id = pg_temp.id('page')),
                            (select gen from claim2 where appointment_id = pg_temp.id('page')), 'synced', 'trb' || (select a from fx) || 'a' || pg_temp.id('page')),
  true, 'its done is recorded');
reset role;
select is((select (google_sync, google_event_id is not null)::text from appointments where id = pg_temp.id('page')), '(pending,t)',
  'the event id is kept, and it waits for Google again');
select is(pg_temp.job('page')::text, '(2,t)', 'the job stays, free to be claimed for the change');

set local role service_role;
create temp table claim3 as select * from google_events_claim(10);
select google_event_done((select a from fx), pg_temp.id('page'), (select locked_until from claim3 where appointment_id = pg_temp.id('page')),
                         (select gen from claim3 where appointment_id = pg_temp.id('page')), 'retry', 'trb' || (select a from fx) || 'a' || pg_temp.id('page'),
                         'CALENDAR_RATE_LIMIT', now() + interval '5 minutes');
reset role;
select is((select (j.due_at = now() + interval '5 minutes', j.locked_until is null, a.google_sync, a.google_sync_code)::text
           from private.google_event_jobs j join appointments a on a.id = j.appointment_id where a.id = pg_temp.id('page')),
  '(t,t,pending,CALENDAR_RATE_LIMIT)', 'retry: due at the time given, still pending, with the reason');
set local role service_role;
select is((select count(*) from google_events_claim(10)), 0::bigint, 'a job waiting to retry is not claimed before its time');
reset role;
update private.google_event_jobs set due_at = now() - interval '1 second' where appointment_id = pg_temp.id('page');
set local role service_role;
create temp table claim4 as select * from google_events_claim(10);
select google_event_done((select a from fx), pg_temp.id('page'), (select locked_until from claim4 where appointment_id = pg_temp.id('page')),
                         (select gen from claim4 where appointment_id = pg_temp.id('page')), 'failed', 'trb' || (select a from fx) || 'a' || pg_temp.id('page'),
                         'CALENDAR_HTTP_400');
reset role;
select is(pg_temp.sync('page'), 'failed CALENDAR_HTTP_400', 'failed: the appointment says why');
select is(pg_temp.job('page')::text, null, 'and its job is gone');

-- ---------------------------------------------------------------- the scope goes after the booking; the invite

-- the own appointment's removal is queued; Google takes calendar access away before it runs
update connections set scopes = array['https://www.googleapis.com/auth/gmail.send'] where client_id = (select a from fx);
update private.google_event_jobs set locked_until = null where appointment_id = pg_temp.id('own');
set local role service_role;
select is((select count(*) from google_events_claim(10)), 0::bigint, 'without calendar access nothing is claimed');
reset role;
select is(pg_temp.sync('own'), 'off NO_SCOPE', 'the appointment says write-back is off');
select is(pg_temp.job('own')::text, null, 'and its job is gone');

update connections set scopes = array['https://www.googleapis.com/auth/calendar.events'] where client_id = (select a from fx);
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$update clients set calendar_google_invite = true where id = (select a from fx)$$, 'an owner turns the invite on');
reset role;
set local role service_role;
insert into booked select 'invite', appointment_book(pg_temp.cal((select a from fx), 'scal'), pg_temp.at(14), pg_temp.pat((select a from fx)));
select is((select (own, invite, person_email)::text from google_events_claim(10) where appointment_id = pg_temp.id('invite')), '(f,t,s@a.test)',
  'with the invite on, the person booked''s sign-in address goes with their job');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
with x as (update clients set calendar_google_invite = false where id = (select a from fx) returning 1)
select is((select count(*) from x), 0::bigint, 'staff cannot change the invite');
select is((select (google_sync, google_event_id is null)::text from appointments where id = pg_temp.id('invite')), '(pending,t)',
  'members read the Google state of their client''s appointments');
reset role;

-- ---------------------------------------------------------------- validation, grants, hygiene

set local role service_role;
select throws_ok($$select google_event_done((select a from fx), 1, now(), 1, 'done', null)$$, '22023', null, 'an outcome that is not one is refused');
select throws_ok($$select google_event_done((select a from fx), 1, now(), 1, 'synced', 'NOT-AN-ID')$$, '22023', null, 'an event id that is not Google''s base32hex is refused');
select throws_ok($$select google_event_done((select a from fx), 1, now(), 1, 'failed', null)$$, '22023', null, 'failed needs its reason');
select throws_ok($$select google_event_done((select a from fx), 1, now(), 1, 'retry', null, 'CALENDAR_HTTP_503')$$, '22023', null, 'retry needs its time');
reset role;
select ok(has_function_privilege('service_role', 'public.google_events_claim(int)', 'execute')
          and has_function_privilege('service_role', 'public.google_event_done(bigint, bigint, timestamptz, int, text, text, text, timestamptz)', 'execute')
          and not has_function_privilege('authenticated', 'public.google_events_claim(int)', 'execute')
          and not has_function_privilege('authenticated', 'public.google_event_done(bigint, bigint, timestamptz, int, text, text, text, timestamptz)', 'execute')
          and not has_function_privilege('anon', 'public.google_events_claim(int)', 'execute')
          and not has_function_privilege('service_role', 'private.google_write_off(bigint)', 'execute')
          and not has_function_privilege('authenticated', 'private.google_write_enqueue()', 'execute'),
  'the claim and done are the service role''s only; the helpers nobody''s');
select ok(not has_table_privilege('authenticated', 'private.google_event_jobs', 'select')
          and not has_table_privilege('service_role', 'private.google_event_jobs', 'select')
          and not has_table_privilege('anon', 'private.google_event_jobs', 'select')
          and (select relrowsecurity from pg_class where oid = 'private.google_event_jobs'::regclass),
  'the job queue is private, with row-level security on');
select is((select count(*) from pg_proc p where p.proname in ('google_events_claim', 'google_event_done', 'google_write_off', 'google_write_enqueue')),
  4::bigint, 'one signature each: no overloads');
select is((select count(*) from pg_proc p where p.proname in ('google_events_claim', 'google_event_done', 'google_write_off', 'google_write_enqueue')
           and p.prosecdef and p.proconfig @> array['search_path=""']), 4::bigint, 'each is security definer with an empty search_path');

select * from finish();
rollback;
