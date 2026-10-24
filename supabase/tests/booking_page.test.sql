begin;
create extension if not exists pgtap with schema extensions;
select plan(73);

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

-- Task R5b-2: the public booking page. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1 (m@a.test)   O = owner of agency 2 (o@c.test)
-- Client A (agency 1, America/Chicago, link "a") with a location (phone), a logo, the contact field equipment_type and the contact Pat
-- (+13125550111, pat@example.test); client C (agency 2) with a contact on +13125550199. Schedule sm (M, Chicago, Mon to Fri 9 to 5).
-- Calendars on A: cal (personal, M, 60 min every 60, notice 0, 365 days, customer_address), rr (round robin), menu (service menu), off
-- (personal, turned off), nobody (personal, no member). mon is the Monday 7 to 13 days ahead.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@a.test'),
  ('33333333-3333-3333-3333-333333333333', 'o@c.test');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '33333333-3333-3333-3333-333333333333')) v (n, u) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into locations (client_id, name, phone) select id, 'Main', '+13125550100' from clients where name = 'A';
insert into payment_settings (client_id, logo_url) select id, 'https://logo.example.test/a.png' from clients where name = 'A';
insert into field_definitions (client_id, object, key, label, type, options)
  select id, 'contact', 'equipment_type', 'Equipment type', 'dropdown', '["AC", "Furnace"]' from clients where name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name, last_name, phone, email)
  select id, 'Pat', 'Lee', '+13125550111', 'pat@example.test' from clients where name = 'A'
  union all select id, 'Cal', 'Other', '+13125550199', null from clients where name = 'C';
set local engine.bulk = off;
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select id, '11111111-1111-1111-1111-111111111111', 'sm', 'America/Chicago' from clients where name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00', '17:00' from availability_schedules s, generate_series(1, 5) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind,
                       active, questions)
  select c.id, v.n, v.n, v.t, case when v.t = 'personal' then '11111111-1111-1111-1111-111111111111'::uuid end, 60, 60, 0, 365, 'customer_address',
         v.is_on, case when v.n = 'cal' then '{equipment_type}'::text[] else '{}' end
  from clients c, (values ('cal', 'personal', true), ('rr', 'round_robin', true), ('menu', 'service_menu', true), ('off', 'personal', false),
                          ('nobody', 'personal', true)) v (n, t, is_on)
  where c.name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, '11111111-1111-1111-1111-111111111111', s.id from calendars k, availability_schedules s where k.slug in ('cal', 'rr', 'menu', 'off');

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from calendars where slug = 'cal') as cal, (select id from calendars where slug = 'off') as off_cal,
       (select id from contacts where first_name = 'Pat') as pat,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon;
grant select on fx to authenticated, service_role;
create function pg_temp.at(p_hour int, p_days int default 0) returns timestamptz language sql as $$
  select ((select mon from fx) + p_days + make_time(p_hour, 0, 0)) at time zone 'America/Chicago' $$;
create function pg_temp.booker(p_name text, p_phone text, p_email text, p_reminders boolean default false, p_offers boolean default false) returns jsonb
language sql as $$
  select jsonb_build_object('name', p_name, 'phone', p_phone, 'email', p_email, 'address', '2930 W Fenmore St, Chicago', 'notes', 'Equipment type: AC',
                            'reminders', p_reminders, 'offers', p_offers, 'reminders_sha256', repeat('a', 64), 'offers_sha256', repeat('b', 64)) $$;
create function pg_temp.events(p_kind text, p_contact bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = p_kind and e.contact_id = p_contact $$;
grant execute on function pg_temp.at(int, int), pg_temp.booker(text, text, text, boolean, boolean) to service_role;

-- ---------------------------------------------------------------- 1. the client's part of the link

select is((select booking_slug from clients where name = 'A'), 'a', 'a client''s link part is its name, made when the client is made');
insert into clients (agency_id, name) select id, 'Northside Heating & Air!' from agencies where name = 'agency-1';
select is((select booking_slug from clients where name = 'Northside Heating & Air!'), 'northside-heating-air', 'lower case, dashes for the rest');
insert into clients (agency_id, name) select id, 'T' from agencies where name = 'agency-1';
select matches((select booking_slug from clients where name = 'T'), '^t-[0-9]+$', 't is kept for one-time links: it takes its id');
select throws_ok($$update clients set booking_slug = 'confirm' where name = 'A'$$, '23514', null, 'confirm is kept too');
-- another agency's owner, through row-level security, makes a client with a name agency 1 already uses: the slug is still free
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
set local role authenticated;
insert into clients (agency_id, name) select id, 'A' from agencies where name = 'agency-2';
reset role;
select is((select booking_slug from clients c join agencies g on g.id = c.agency_id where c.name = 'A' and g.name = 'agency-2'),
          'a-' || (select c.id from clients c join agencies g on g.id = c.agency_id where c.name = 'A' and g.name = 'agency-2'),
          'a member making a client gets a free link part (the trigger reads every client''s, as a definer)');
select ok((select prosecdef from pg_proc where oid = 'private.client_booking_slug()'::regprocedure), 'the slug trigger is a security definer');

-- ---------------------------------------------------------------- 2. what the page shows, and the same nothing for the rest

set local role service_role;
select is((select booking_page_view('a', 'cal') - 'calendar_id' - 'client_id'),
          jsonb_build_object('business', 'A', 'timezone', 'America/Chicago', 'status_only', false, 'logo_url', 'https://logo.example.test/a.png',
                             'phone', '+13125550100', 'name', 'cal', 'description', null, 'duration_min', 60, 'price_cents', null,
                             'location_kind', 'customer_address', 'location_text', null, 'max_days_ahead', 365, 'search_listed', false,
                             'started_leads', true, 'confirm_new_bookers', false,
                             'questions', '[{"key": "equipment_type", "label": "Equipment type", "type": "dropdown", "options": ["AC", "Furnace"]}]'::jsonb),
          'a personal calendar that is on: the business, the service and its facts, the questions');
select is((select count(*) from (values (booking_page_view('nope', 'cal')), (booking_page_view('a', 'nope')), (booking_page_view('a', 'off')),
                                        (booking_page_view('a', 'rr')), (booking_page_view('a', 'menu')), (booking_page_view('a', 'nobody')),
                                        (booking_page_view('northside-heating-air', 'cal'))) v (x) where x is null),
          7::bigint, 'unknown client, unknown calendar, off, round robin, service menu, nobody on it, another client''s link: all the same null');
reset role;
update clients set deleted_at = now(), deleted_from_status = status where id = (select a from fx);
set local role service_role;
select is(booking_page_view('a', 'cal'), null, 'a client in Deleted: null too');
reset role;
update clients set deleted_at = null, deleted_from_status = null where id = (select a from fx);
select ok(not has_function_privilege('anon', 'public.booking_page_view(text, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_page_view(text, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_page_take(bigint, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_page_lead(bigint, jsonb, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea)', 'execute')
          and not has_function_privilege('anon', 'public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_confirm_view(bytea)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_confirm_use(bytea)', 'execute')
          and has_function_privilege('service_role', 'public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea)', 'execute'),
          'the page''s functions are the service role''s only');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('booking_page_view', 'booking_page_take', 'booking_page_lead', 'booking_page_book',
                                                        'booking_confirm_view', 'booking_confirm_use', 'calendar_save')
             and p.prosecdef and p.proconfig = array['search_path=""']), 7::bigint, 'each one signature, a definer with an empty search_path');

-- ---------------------------------------------------------------- 3. the counters (per IP before Google, per calendar a day)

set local role service_role;
select is((select count(*) from generate_series(1, 10) g where booking_page_take((select cal from fx), '203.0.113.7') is null), 10::bigint,
          'ten booking tries an hour from one IP go on');
select is(booking_page_take((select cal from fx), '203.0.113.7'), 'ip', 'the eleventh is refused (counted in the database)');
select is(booking_page_take((select cal from fx), '203.0.113.8'), null, 'another IP still goes on');
select throws_ok($$select booking_page_take((select off_cal from fx), '203.0.113.9')$$, 'BK002', null, 'a calendar that is off takes no tries');
reset role;
select is((select count(*) from private.booking_hits where octet_length(ip_hash) = 32), 11::bigint, 'each try counted once, by a hash of its IP');
select ok(not exists (select 1 from private.booking_hits h where encode(h.ip_hash, 'escape') like '%203.0.113%'), 'no counter keeps the IP itself');
delete from private.booking_hits;
-- 50 bookings from the page in the last day fill the calendar
set local engine.bulk = on;
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, booked_via, created_at)
  select fx.a, fx.pat, 'Old', now() - make_interval(days => g + 30), now() - make_interval(days => g + 30) + interval '1 hour', fx.cal, 'booking_page', now() - interval '1 hour'
  from fx, generate_series(1, 50) g;
set local engine.bulk = off;
set local role service_role;
select is(booking_page_take((select cal from fx), '203.0.113.10'), 'calendar', 'a calendar with 50 page bookings today takes no more tries');
select throws_ok($$select booking_page_book((select cal from fx), pg_temp.at(9), pg_temp.booker('Ann Doe', '+13125550120', 'ann@example.test'), 'America/Chicago', '{}', null)$$,
                 'BK024', null, 'nor bookings');
reset role;

-- ---------------------------------------------------------------- 7. Booking spike (with the 50 above)

select is((select count(*) from health_problems where key = 'booking_spike:' || (select cal from fx) and resolved_at is null), 0::bigint, 'no spike before the check');
select private.health_check();
select matches((select words from health_problems where key = 'booking_spike:' || (select cal from fx) and resolved_at is null),
               '^Booking spike on cal for A: 50 bookings and started bookings from its booking page in the last day',
               'Health raises Booking spike: 50 in a day, more than 5 times its daily average (none before)');
-- the same 50 spread over the 7 days before (about 7 a day), and 12 today: no spike (12 is under 5 times 7)
update appointments set created_at = now() - make_interval(days => (1 + id % 7)::int, hours => 1) where title = 'Old';
set local engine.bulk = on;
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, booked_via)
  select fx.a, fx.pat, 'Today', now() - make_interval(days => g + 100), now() - make_interval(days => g + 100) + interval '1 hour', fx.cal, 'booking_page'
  from fx, generate_series(1, 12) g;
set local engine.bulk = off;
insert into private.booking_hits (client_id, calendar_id, kind, ip_hash, at)
  select fx.a, fx.cal, 'lead', sha256('x'::bytea), now() - interval '9 days' from fx;
select private.health_check();
select is((select count(*) from health_problems where key = 'booking_spike:' || (select cal from fx) and resolved_at is null), 0::bigint,
          'within 5 times its daily average: the problem clears');
select is((select count(*) from private.booking_hits), 0::bigint, 'the check drops counters older than 8 days');
delete from appointments where title in ('Old', 'Today');

-- ---------------------------------------------------------------- 5. the partial lead

set local role service_role;
select booking_page_lead((select cal from fx), '{"phone": "+13125550130"}', '198.51.100.1');
reset role;
select is((select count(*) from contacts where phone = '+13125550130'), 1::bigint, 'a partial lead makes a contact');
select is((select row(source, tags) from contacts where phone = '+13125550130')::text, row('booking', '{"Started a booking"}'::text[])::text,
          'marked "Started a booking"');
select is((select count(*) from consents c join contacts k on k.id = c.contact_id where k.phone = '+13125550130'), 0::bigint, 'with no consent');
select is(pg_temp.events('contact.created', (select id from contacts where phone = '+13125550130'))
          + pg_temp.events('contact.tag_added', (select id from contacts where phone = '+13125550130')), 0::bigint,
          'and no event a workflow could message it from');
select is((select row(t.title, t.assignee_user_id, t.done_at is null)::text from tasks t join contacts k on k.id = t.contact_id where k.phone = '+13125550130'),
          row('Started a booking on cal: follow up if they do not book', '11111111-1111-1111-1111-111111111111'::uuid, true)::text,
          'the team gets a task, for the calendar''s person');
select is((select a.body ->> 'text' from activities a join contacts k on k.id = a.contact_id where k.phone = '+13125550130'),
          'Started a booking on cal and has not chosen a time yet.', 'and a timeline line');
set local role service_role;
select booking_page_lead((select cal from fx), '{"name": "Mara Whitfield", "phone": "+13125550130", "email": "mara@example.test"}', '198.51.100.1');
reset role;
select is((select row(first_name, last_name, email)::text from contacts where phone = '+13125550130'), row('Mara', 'Whitfield', 'mara@example.test')::text,
          'the lead''s own contact gets what it lacked');
select is((select count(*) from tasks t join contacts k on k.id = t.contact_id where k.phone = '+13125550130'), 1::bigint, 'one lead a day: one task');
insert into contacts (client_id, first_name) select a, 'Normal' from fx;
select is(pg_temp.events('contact.created', (select id from contacts where first_name = 'Normal')), 1::bigint, 'a contact made by anything else still has its event');
-- a match by phone with other details: nothing about Pat changes, the team still gets the lead
set local role service_role;
select booking_page_lead((select cal from fx), '{"name": "Someone Else", "phone": "+13125550111", "email": "other@example.test"}', '198.51.100.1');
reset role;
select is((select row(first_name, last_name, phone, email, tags)::text from contacts where id = (select pat from fx)),
          row('Pat', 'Lee', '+13125550111', 'pat@example.test', '{}'::text[])::text, 'a matched contact is never changed, nor marked');
select is((select count(*) from tasks where contact_id = (select pat from fx)), 1::bigint, 'it gets the task and the line');
-- a contact the lead did not make, matched twice in a day, never gets what it lacks either
insert into contacts (client_id, first_name, phone) select a, 'Quinn', '+13125550150' from fx;
set local role service_role;
select booking_page_lead((select cal from fx), '{"phone": "+13125550150"}', '198.51.100.3');
select booking_page_lead((select cal from fx), '{"name": "Not Quinn", "phone": "+13125550150", "email": "q@example.test"}', '198.51.100.3');
reset role;
select is((select row(first_name, last_name, email)::text from contacts where phone = '+13125550150'), row('Quinn', null::text, null::text)::text,
          'a matched contact''s empty fields stay empty');
-- C's contact's phone on A's page: matched inside A only, so a new contact on A
set local role service_role;
select booking_page_lead((select cal from fx), '{"phone": "+13125550199"}', '198.51.100.1');
reset role;
select is((select count(*) from contacts where phone = '+13125550199' and client_id = (select a from fx)), 1::bigint, 'another client''s contact is never matched');
update calendars set started_leads = false where slug = 'cal';
set local role service_role;
select booking_page_lead((select cal from fx), '{"phone": "+13125550131"}', '198.51.100.1');
reset role;
select is((select count(*) from contacts where phone = '+13125550131'), 0::bigint, 'the calendar''s switch off: nothing is saved');
update calendars set started_leads = true where slug = 'cal';
set local role service_role;
select throws_ok($$select booking_page_lead((select cal from fx), '{"phone": "312"}', '198.51.100.1')$$, 'BK005', null, 'a phone that is not E.164 is refused');
-- 20 an hour per IP (4 counted so far above, and one refused while off is not counted), then nothing
select is((select count(*) from (select booking_page_lead((select cal from fx), jsonb_build_object('phone', '+1312555' || (2000 + g)), '198.51.100.1')
                                  from generate_series(1, 17) g) x),
          17::bigint, 'the lead calls answer nothing either way');
reset role;
select is((select count(*) from contacts where phone like '+1312555200%' or phone like '+1312555201%'), 16::bigint, 'the 20th lead of the hour from one IP is the last saved');
-- 50 a day per calendar
delete from private.booking_hits;
insert into private.booking_hits (client_id, calendar_id, kind, ip_hash) select fx.a, fx.cal, 'lead', sha256(g::text::bytea) from fx, generate_series(1, 50) g;
set local role service_role;
select booking_page_lead((select cal from fx), '{"phone": "+13125550140"}', '198.51.100.2');
reset role;
select is((select count(*) from contacts where phone = '+13125550140'), 0::bigint, 'a calendar with 50 partial leads today saves no more');
delete from private.booking_hits;

-- ---------------------------------------------------------------- 6. booking

set local role service_role;
select is((select jsonb_object_keys(booking_page_book((select cal from fx), pg_temp.at(9), pg_temp.booker('Ann Doe', '+13125550120', 'ann@example.test', true, true),
                                                      'America/New_York', '{"ip": "203.0.113.20", "user_agent": "Test agent"}', null)) order by 1 limit 1),
          'appointment_id', 'a new booker is booked');
reset role;
select is((select row(a.booked_via, a.location_text, a.notes, a.timezone, k.first_name, k.last_name, k.source)::text
           from appointments a join contacts k on k.id = a.contact_id where a.starts_at = pg_temp.at(9)),
          row('booking_page', '2930 W Fenmore St, Chicago', 'Equipment type: AC', 'America/New_York', 'Ann', 'Doe', 'booking')::text,
          'through appointment_book: the page''s booking, the visitor''s address, the answers, their zone, a new contact');
select is((select array_agg(c.channel || ' ' || c.purpose || ' ' || c.status || ' ' || c.source order by c.channel, c.purpose)
           from consents c join contacts k on k.id = c.contact_id where k.phone = '+13125550120'),
          '{"email marketing granted booking_page","sms marketing granted booking_page","sms transactional granted booking_page"}'::text[],
          'each ticked box writes its consent rows');
select ok((select bool_and(c.evidence::jsonb ->> 'ip' = '203.0.113.20' and c.evidence::jsonb ->> 'user_agent' = 'Test agent'
                           and c.evidence::jsonb ->> 'wording_sha256' ~ '^[ab]{64}$' and c.evidence::jsonb ? 'at' and c.evidence::jsonb ? 'appointment_id')
           from consents c join contacts k on k.id = c.contact_id where k.phone = '+13125550120'),
          'with the evidence: the wording''s sha256, the IP, the user agent and the time');
-- no boxes: no consent; a taken time: BK001
set local role service_role;
select booking_page_book((select cal from fx), pg_temp.at(10), pg_temp.booker('Bo Ray', '+13125550121', 'bo@example.test'), 'America/Chicago', '{}', null);
select throws_ok($$select booking_page_book((select cal from fx), pg_temp.at(10), pg_temp.booker('Cy Fox', '+13125550122', 'cy@example.test'), 'America/Chicago', '{}', null)$$,
                 'BK001', null, 'a time just taken is BK001 (the page offers the next ones)');
select throws_ok($$select booking_page_book((select cal from fx), pg_temp.at(11), pg_temp.booker('Cy Fox', '+13125550122', '') , 'America/Chicago', '{}', null)$$,
                 'BK005', null, 'the page books with a name, a phone and an email');
select throws_ok($$select booking_page_book((select cal from fx), pg_temp.at(11), pg_temp.booker('Cy Fox', '+13125550122', 'cy@example.test') - 'address', 'America/Chicago', '{}', null)$$,
                 'BK005', null, 'and the address for a visit at the customer''s');
reset role;
select is((select count(*) from consents c join contacts k on k.id = c.contact_id where k.phone = '+13125550121'), 0::bigint, 'no box ticked: no consent row');
-- a booker who matches Pat: Pat stays as Pat, the timeline says what differed, the consent rows are new, and the answer has the same keys
set local role service_role;
select is((select array_agg(k order by k) from jsonb_object_keys(booking_page_book((select cal from fx), pg_temp.at(12), pg_temp.booker('P Lee', '+13125550111', 'new@example.test', true),
                                                                                   'America/Chicago', '{}', null)) k),
          '{appointment_id,confirm,contact_id}'::text[], 'a matched booker gets the same answer as a new one');
reset role;
select is((select row(first_name, last_name, phone, email)::text from contacts where id = (select pat from fx)), row('Pat', 'Lee', '+13125550111', 'pat@example.test')::text,
          'a match never changes the name, phone or email');
select matches((select a.body ->> 'text' from activities a where a.contact_id = (select pat from fx) and a.body ->> 'text' like 'Booked with%'),
               '^Booked with details that differ: name P Lee, email new@example.test$', 'staff see what differed');
select is((select count(*) from consents where contact_id = (select pat from fx) and source = 'booking_page'), 1::bigint, 'and the ticked box is a new row');
-- the lead's own contact (Mara) books: its mark goes, its task is done, its contact.created comes now, once
set local role service_role;
select booking_page_book((select cal from fx), pg_temp.at(13), pg_temp.booker('Mara Whitfield', '+13125550130', 'mara@example.test'), 'America/Chicago', '{}', null);
reset role;
select is((select row(tags, (select count(*) from contacts x where x.phone = '+13125550130'))::text from contacts where phone = '+13125550130'),
          row('{}'::text[], 1::bigint)::text, 'the lead books on its own contact, and loses the mark');
select is((select count(*) from tasks t join contacts k on k.id = t.contact_id where k.phone = '+13125550130' and t.done_at is not null), 1::bigint, 'its task is done');
select is(pg_temp.events('contact.created', (select id from contacts where phone = '+13125550130')), 1::bigint, 'its contact.created comes with the booking');

-- ---------------------------------------------------------------- 6b. Confirm new bookers

update calendars set confirm_new_bookers = true where slug = 'cal';
set local role service_role;
select is((booking_page_book((select cal from fx), pg_temp.at(9, 1), pg_temp.booker('Ed Moss', '+13125550124', 'ed@example.test'), 'America/Chicago', '{}',
                             sha256('token-ed'::bytea))) ->> 'confirm', 'email', 'a booker with no other history gets a link, by email');
select is((booking_page_book((select cal from fx), pg_temp.at(10, 1), pg_temp.booker('Flo Kim', '+13125550125', 'flo@example.test', true), 'America/Chicago', '{}',
                             sha256('token-flo'::bytea))) ->> 'confirm', 'sms', 'by text with the reminders box ticked');
select is((booking_page_book((select cal from fx), pg_temp.at(11, 1), pg_temp.booker('Pat Lee', '+13125550111', 'pat@example.test'), 'America/Chicago', '{}',
                             sha256('token-pat'::bytea))) ->> 'confirm', null, 'a booker with other appointments gets none');
select is(booking_confirm_view(sha256('token-ed'::bytea)) ->> 'state', 'open', 'the link''s page: open');
select is(booking_confirm_use(sha256('token-ed'::bytea)), true, 'its button confirms');
reset role;
select is((select status from appointments where starts_at = pg_temp.at(9, 1)), 'confirmed', 'the appointment is confirmed');
set local role service_role;
select is(booking_confirm_view(sha256('token-ed'::bytea)) ->> 'state', 'done', 'the page says so after');
select is(booking_confirm_view(sha256('token-pat'::bytea)), null, 'a token nobody holds: null');
select is(booking_confirm_use(sha256('nobody'::bytea)), false, 'and its button does nothing');
reset role;
update private.booking_confirms set expires_at = now() - interval '1 minute' where token_hash = sha256('token-flo'::bytea);
set local role service_role;
select is(booking_confirm_view(sha256('token-flo'::bytea)) ->> 'state', 'expired', 'past its time: expired');
select is(booking_confirm_use(sha256('token-flo'::bytea)), false, 'and it confirms nothing');
reset role;
select is((select status from appointments where starts_at = pg_temp.at(10, 1)), 'booked', 'that appointment stays unconfirmed');
-- the team confirmed it first (the Calendar's Status): its link says it is confirmed
update appointments set status = 'confirmed' where starts_at = pg_temp.at(10, 1);
update private.booking_confirms set expires_at = now() + interval '1 day' where token_hash = sha256('token-flo'::bytea);
set local role service_role;
select is(booking_confirm_view(sha256('token-flo'::bytea)) ->> 'state', 'done', 'a booking the team confirmed first reads confirmed on its link');
reset role;

-- ---------------------------------------------------------------- 2b. Settings saves the switches and questions

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select calendar_save((select a from fx), (select cal from fx),
  (select to_jsonb(k) || '{"search_listed": true, "confirm_new_bookers": false, "started_leads": false, "questions": []}' from calendars k where k.slug = 'cal'))$$,
  'an owner saves the booking page''s switches');
select throws_ok($$select calendar_save((select a from fx), (select cal from fx),
  (select to_jsonb(k) || '{"questions": ["not_a_field"]}' from calendars k where k.slug = 'cal'))$$, '22023', null, 'a question is one of the client''s contact fields');
reset role;
select is((select row(search_listed, confirm_new_bookers, started_leads, questions)::text from calendars where slug = 'cal'),
          row(true, false, false, '{}'::text[])::text, 'saved');

-- a funding client's offers box is by email only (status-only texts; last: a funding client's pack never changes back)
update clients set pack_key = 'funding' where id = (select a from fx);
set local role service_role;
select booking_page_book((select cal from fx), pg_temp.at(14), pg_temp.booker('Di Lane', '+13125550123', 'di@example.test', false, true), 'America/Chicago', '{}', null);
reset role;
select is((select array_agg(c.channel) from consents c join contacts k on k.id = c.contact_id where k.phone = '+13125550123'), '{email}'::text[],
          'a funding client''s offers: email only, never texts');

select * from finish();
rollback;
