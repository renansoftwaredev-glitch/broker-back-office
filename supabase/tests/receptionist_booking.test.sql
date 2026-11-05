begin;
create extension if not exists pgtap with schema extensions;
select plan(86);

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

-- Task RXb-1 (spec rx-receptionist-spec.md revision 2.2, §8.4, §10.10, §15.3, §15.4; C288, C312, C334, C335; EN514 Q2): booking by voice.
--  * receptionist_find_times (service role): free times on the owner's allowed calendars only, never a class calendar, an inactive one, an
--    unlisted one, another client's, or one whose service takes a deposit; up to 3, a morning and an afternoon a day; from the day asked
--    (after today), else tomorrow, in the client's zone; for the service named.
--  * receptionist_book (service role): one booking a call, booked_via 'ai', through appointment_book (its slot check, its events); never a
--    deposit service (I6); the session's contact, or for a call with none the keypad number's, made or matched, with calls.contact_new true
--    only for a contact this call made (C335); the caller's address into the appointment's notes (C334).
--  * Both: a live session of this client at its socket's generation, not ended, not in Deleted (RC023, C288, EN100); never a funding,
--    credit-repair or healthcare client (RC001). Every refusal writes nothing.
-- Fixtures (superuser, C296; rolled back at the end): agency 1 with S (Monday to Friday 9 to 5), K (Saturdays) and R (Saturdays 9 to 10).
-- Client A (America/Chicago; contacts Old "Ann" +13125550111 and New +13125550122): services Furnace tune-up (a price, no deposit), New
-- system install (a fixed deposit), Duct cleaning (a deposit of 20% of its price), Roof check, Old service (inactive); calendars visit (personal, S, the tune-up), menu (service menu, S), team
-- (round robin, S), class (class, K), deposit (personal, K, the install), off (personal, K, inactive), unlisted (personal, K), roof
-- (personal, R, the roof check). The owner's list: visit, menu, team, class, deposit, off and bcal (client B's calendar, K). Client F (a
-- funding pack) and Z (put in Deleted later). Every calendar books 60 minutes every 60, no notice. mon is the Monday 7 to 13 days ahead;
-- sat the Saturday before it.
-- Fix round 1 (EN547): calendar home on A (S's, a customer-address calendar, on the list after visit, so it never changes which calendar a
-- time is read from); clients H (a pack flagged hipaa after the client was made) and CR (credit repair); client C in a zone where it is now
-- noon (an Etc/GMT zone picked from the clock), with T free every day from 00:00 to 24:00 on calendar always, so today always has free
-- time left, whatever the hour or the day the file runs (m7).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name, is_demo) values ('agency-1', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, u.u::uuid, 'owner' from agencies a,
    (values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
            ('66666666-6666-6666-6666-666666666666')) u (u);
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.c, v.p, 'America/Chicago', now() - interval '1 day' from agencies a,
    (values ('A', null), ('B', null), ('F', 'funding'), ('Z', null), ('C', null), ('CR', 'credit-repair')) v (c, p);
insert into packs (key, version, archetype, name, definition) values ('rx-test-health', 1, 'a', 'Health', '{}');
insert into clients (agency_id, name, pack_key, pack_version, timezone) select id, 'H', 'rx-test-health', 1, 'America/Chicago' from agencies;
update packs set definition = '{"compliance_flags": ["hipaa"]}' where key = 'rx-test-health';
-- C's zone: an Etc/GMT zone where the local hour is 12 now (Etc/GMT+5 is UTC-5)
create temp table zone as
select case when h.x > 0 then 'Etc/GMT+' || h.x when h.x < 0 then 'Etc/GMT-' || -h.x else 'Etc/GMT' end as z
from (select extract(hour from now() at time zone 'UTC')::int - 12 as x) h;
update clients set timezone = (select z from zone) where name = 'C';
insert into contacts (client_id, first_name, phone)
  select c.id, v.f, v.p from clients c
  join (values ('A', 'Ann', '+13125550111'), ('A', null, '+13125550122'), ('B', 'Bea', '+13125550144')) v (n, f, p) on v.n = c.name;
insert into services (client_id, name, duration_min, price_cents, deposit_cents, active)
  select c.id, v.n, 60, v.price, v.deposit, v.active from clients c
  join (values ('A', 'Furnace tune-up', 12900, null, true), ('A', 'New system install', 500000, 10000, true), ('A', 'Duct cleaning', 30000, null, true), ('A', 'Roof check', null, null, true),
               ('A', 'Old service', null, null, false), ('B', 'B visit', null, null, true)) v (c, n, price, deposit, active) on v.c = c.name;
update services set deposit_percent_bp = 2000 where name = 'Duct cleaning';
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select c.id, v.u::uuid, v.n, 'America/Chicago' from clients c,
    (values ('11111111-1111-1111-1111-111111111111', 'S'), ('22222222-2222-2222-2222-222222222222', 'K'), ('55555555-5555-5555-5555-555555555555', 'R')) v (u, n)
  where c.name in ('A', 'B');
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select c.id, '66666666-6666-6666-6666-666666666666', 'T', (select z from zone) from clients c where c.name = 'C';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '00:00'::time, '24:00'::time from availability_schedules s, generate_series(0, 6) d where s.name = 'T';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d where s.name = 'S';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, 6, '09:00'::time, case s.name when 'K' then '17:00'::time else '10:00'::time end from availability_schedules s where s.name in ('K', 'R');
insert into calendars (client_id, name, slug, type, owner_user_id, service_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, active)
  select c.id, v.n, v.n, v.t, v.u::uuid, (select x.id from services x where x.client_id = c.id and x.name = v.svc), 60, 60, 0, 365, v.active
  from clients c
  join (values ('A', 'visit', 'personal', '11111111-1111-1111-1111-111111111111', 'Furnace tune-up', true), ('A', 'menu', 'service_menu', null, null, true),
               ('A', 'team', 'round_robin', null, null, true), ('A', 'class', 'class', null, null, true),
               ('A', 'deposit', 'personal', '22222222-2222-2222-2222-222222222222', 'New system install', true),
               ('A', 'off', 'personal', '22222222-2222-2222-2222-222222222222', null, false),
               ('A', 'unlisted', 'personal', '22222222-2222-2222-2222-222222222222', null, true),
               ('A', 'roof', 'personal', '55555555-5555-5555-5555-555555555555', 'Roof check', true),
               ('A', 'home', 'personal', '11111111-1111-1111-1111-111111111111', null, true),
               ('B', 'bcal', 'personal', '22222222-2222-2222-2222-222222222222', null, true),
               ('C', 'always', 'personal', '66666666-6666-6666-6666-666666666666', null, true)) v (c, n, t, u, svc, active) on v.c = c.name;
update calendars set location_kind = 'customer_address' where slug = 'home';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k
  join availability_schedules s on s.client_id = k.client_id
   and s.name = case when k.slug in ('visit', 'menu', 'team', 'home') then 'S' when k.slug = 'roof' then 'R' when k.slug = 'always' then 'T' else 'K' end;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from clients where name = 'F') as f, (select id from clients where name = 'Z') as z,
       (select id from clients where name = 'C') as c, (select id from clients where name = 'H') as h, (select id from clients where name = 'CR') as cr,
       (select id from calendars where slug = 'home') as home, (select id from calendars where slug = 'always') as always,
       (select id from contacts where first_name = 'Ann') as old, (select id from contacts where phone = '+13125550122') as new,
       (select id from services where name = 'Furnace tune-up') as tune, (select id from services where name = 'New system install') as install,
       (select id from services where name = 'Duct cleaning') as duct,
       (select id from services where name = 'Roof check') as roof_svc, (select id from services where name = 'Old service') as old_svc,
       (select id from services where name = 'B visit') as b_svc,
       (select id from calendars where slug = 'visit') as visit, (select id from calendars where slug = 'menu') as menu,
       (select id from calendars where slug = 'team') as team, (select id from calendars where slug = 'class') as class,
       (select id from calendars where slug = 'deposit') as deposit, (select id from calendars where slug = 'off') as off,
       (select id from calendars where slug = 'unlisted') as unlisted, (select id from calendars where slug = 'roof') as roof,
       (select id from calendars where slug = 'bcal') as bcal,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 - 2 as sat;
insert into receptionist_settings (client_id, status, record, allowed_fields, allowed_calendars)
  select c.id, 'live', false, '{contact.first_name}',
         case when c.id = x.c then array[x.always] else array[x.visit, x.menu, x.team, x.class, x.deposit, x.off, x.bcal, x.home] end
  from fx x, clients c where c.id in (x.a, x.f, x.z, x.c, x.h, x.cr);
-- the start of a day in C's zone
create function pg_temp.c_day(p_offset int) returns timestamptz language sql as $$
  select (((now() at time zone (select z from zone))::date + p_offset)::timestamp) at time zone (select z from zone)
$$;

create function pg_temp.at(p_day date, p_time time) returns timestamptz language sql as $$ select (p_day + p_time) at time zone 'America/Chicago' $$;
-- a call in for a contact (null: a withheld caller), recorded as the `in` step records it
create function pg_temp.call(p_client bigint, p_sid text, p_contact bigint, p_new boolean default null) returns bigint language sql as $$
  select public.call_record(p_client, jsonb_strip_nulls(jsonb_build_object('provider', 'twilio', 'provider_call_id', p_sid, 'direction', 'in',
                                                                            'contact_id', p_contact, 'contact_new', p_new)));
$$;
-- its live session, its socket's claim made at generation 1 (fixtures, C296): the caller's number, and whether Twilio attested it
create function pg_temp.session(p_call bigint, p_from text, p_verified boolean) returns uuid language sql as $$
  insert into receptionist_sessions (client_id, call_id, contact_id, kind, caller_sha256, caller_verified, key_sha256, key_used_at, socket_open_at, socket_gen, notice_sent_at)
  select c.client_id, c.id, c.contact_id, 'live', private.phone_hash(coalesce(p_from, 'withheld')), p_verified, sha256(convert_to(gen_random_uuid()::text, 'UTF8')),
         now(), now(), 1, now()
  from calls c where c.id = p_call
  returning id;
$$;
create function pg_temp.times(p_session uuid, p_service bigint, p_day date, p_gen int default 1, p_client bigint default null)
returns table (calendar_id bigint, starts_at timestamptz, service_id bigint, fee boolean, address boolean) language sql as $$
  select * from public.receptionist_find_times(coalesce(p_client, (select a from fx)), p_session, p_gen, p_service, p_day);
$$;
create function pg_temp.book(p_session uuid, p_calendar bigint, p_at timestamptz, p_service bigint default null, p_phone text default null,
                             p_address text default null, p_gen int default 1, p_client bigint default null) returns bigint language sql as $$
  select public.receptionist_book(coalesce(p_client, (select a from fx)), p_session, p_gen, p_calendar, p_at, p_service, p_phone, p_address);
$$;
create function pg_temp.events(p_kind text, p_subject bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = p_kind and e.subject_id = p_subject;
$$;

-- the sessions: New (the call made the contact, unverified), Old verified, three withheld callers, one for the session checks, one whose
-- contact is not its call's; F's and Z's
create temp table s as
select pg_temp.session(pg_temp.call((select a from fx), 'CA1', (select new from fx), true), '+13125550122', false) as s1,
       pg_temp.session(pg_temp.call((select a from fx), 'CA2', (select old from fx), false), '+13125550111', true) as s2,
       pg_temp.session(pg_temp.call((select a from fx), 'CAW1', null), null, false) as w1,
       pg_temp.session(pg_temp.call((select a from fx), 'CAW2', null), null, false) as w2,
       pg_temp.session(pg_temp.call((select a from fx), 'CA3', (select old from fx), false), '+13125550111', false) as s3,
       pg_temp.session(pg_temp.call((select a from fx), 'CA4', (select old from fx), false), '+13125550111', false) as s4,
       pg_temp.session(pg_temp.call((select f from fx), 'CAF', null), null, false) as sf,
       pg_temp.session(pg_temp.call((select z from fx), 'CAZ', null), null, false) as sz,
       pg_temp.session(pg_temp.call((select a from fx), 'CA5', (select old from fx), false), '+13125550111', false) as s5,
       pg_temp.session(pg_temp.call((select a from fx), 'CA6', (select old from fx), false), '+13125550111', false) as s6,
       pg_temp.session(pg_temp.call((select a from fx), 'CA7', (select old from fx), false), '+13125550111', false) as s7,
       pg_temp.session(pg_temp.call((select c from fx), 'CAC', null), null, false) as sc,
       pg_temp.session(pg_temp.call((select h from fx), 'CAH', null), null, false) as sh,
       pg_temp.session(pg_temp.call((select cr from fx), 'CACR', null), null, false) as scr;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where name = 'Z';
grant select on fx, s, zone to service_role;

-- ---------------------------------------------------------------- who may call them, and how they are made

select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.receptionist_book(bigint, uuid, integer, bigint, timestamp with time zone, bigint, text, text)',
                             'public.receptionist_find_times(bigint, uuid, integer, bigint, date)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true], 'the two definers are the service role''s only');
select is((select array_agg(has_function_privilege(r, 'private.receptionist_live(bigint, uuid, integer)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'the session check is no API role''s');
select is((select count(*) from pg_proc where proname in ('receptionist_find_times', 'receptionist_book', 'receptionist_live')
             and prosecdef and proconfig @> array['search_path=""']), 3::bigint, 'each definer runs with an empty search_path');
select is((select count(*) from pg_proc where proname in ('receptionist_find_times', 'receptionist_book', 'receptionist_live')), 3::bigint, 'no overloads');
select is(array[has_column_privilege('authenticated', 'public.receptionist_sessions', 'appointment_id', 'select'),
                has_column_privilege('authenticated', 'public.receptionist_sessions', 'appointment_id', 'update'),
                has_column_privilege('service_role', 'public.receptionist_sessions', 'appointment_id', 'update')],
  array[true, false, false], 'members read the visit a call booked; only the definer writes it');
select ok((select pg_get_constraintdef(oid) from pg_constraint where conname = 'appointments_booked_via_check') like '%''ai''%',
  'appointments already take booked_via ''ai'' (20261022200537_calendars.sql), so the check is not made again');

set local role service_role;
select is((select count(*) from public.receptionist_find_times((select a from fx), (select s1 from s), 1, null, (select sat from fx))), 3::bigint,
  'the service role reads the times');
reset role;

-- ---------------------------------------------------------------- find_times

select results_eq(
  $$ select calendar_id, starts_at, service_id from pg_temp.times((select s1 from s), null, (select sat from fx)) $$,
  $$ values ((select visit from fx), pg_temp.at((select mon from fx), '09:00'), (select tune from fx)),
            ((select visit from fx), pg_temp.at((select mon from fx), '12:00'), (select tune from fx)),
            ((select visit from fx), pg_temp.at((select mon from fx) + 1, '09:00'), (select tune from fx)) $$,
  'from the day asked: three free times, the first of each morning and afternoon, on the owner''s calendars only: the Saturday times of the class, deposit, inactive, unlisted and other client''s calendars are never offered');
select results_eq(
  $$ select calendar_id, starts_at, service_id from pg_temp.times((select s1 from s), null, (select mon from fx) + 1) $$,
  $$ values ((select visit from fx), pg_temp.at((select mon from fx) + 1, '09:00'), (select tune from fx)),
            ((select visit from fx), pg_temp.at((select mon from fx) + 1, '12:00'), (select tune from fx)),
            ((select visit from fx), pg_temp.at((select mon from fx) + 2, '09:00'), (select tune from fx)) $$,
  'a weekday asked starts on that day');
-- I1 (EN547), m7: from today, on C's calendar, which always has free time left today
create temp table today_free as
select min(f.starts_at) as t from private.calendar_slots_for((select always from fx), pg_temp.c_day(0), pg_temp.c_day(1), (select z from zone)) f
where f.reason is null;
select ok((select t from today_free) is not null, 'the fixture has free time left today, whatever the hour the file runs');
select is((select min(starts_at) from pg_temp.times((select sc from s), null, null, p_client => (select c from fx))), (select t from today_free),
  'no day asked: from today''s first free time, in the client''s zone (I1)');
select is(array(select starts_at from pg_temp.times((select sc from s), null, (now() at time zone (select z from zone))::date, p_client => (select c from fx))),
          array(select starts_at from pg_temp.times((select sc from s), null, null, p_client => (select c from fx))), 'today asked: from today too (I1)');
select is(array(select starts_at from pg_temp.times((select sc from s), null, (now() at time zone (select z from zone))::date - 20, p_client => (select c from fx))),
          array(select starts_at from pg_temp.times((select sc from s), null, null, p_client => (select c from fx))), 'a past day asked: from today');
select is((select min(starts_at) from pg_temp.times((select sc from s), null, (now() at time zone (select z from zone))::date + 1, p_client => (select c from fx))),
  pg_temp.c_day(1), 'tomorrow asked: from tomorrow''s first time');
select results_eq(
  $$ select calendar_id, starts_at, service_id from pg_temp.times((select s1 from s), (select roof_svc from fx), (select sat from fx)) $$,
  $$ values ((select menu from fx), pg_temp.at((select mon from fx), '09:00'), (select roof_svc from fx)),
            ((select menu from fx), pg_temp.at((select mon from fx), '12:00'), (select roof_svc from fx)),
            ((select menu from fx), pg_temp.at((select mon from fx) + 1, '09:00'), (select roof_svc from fx)) $$,
  'for the service named: the service menu offers it (the roof calendar is not on the owner''s list)');
select is(array(select fee from pg_temp.times((select s1 from s), null, (select sat from fx))), array[true, true, true],
  'each time says whether its service has a price, for the fee line (m2)');
select is(array(select fee from pg_temp.times((select s1 from s), (select roof_svc from fx), (select sat from fx))), array[false, false, false],
  '... a service with no price has none');
select is((select count(*) from pg_temp.times((select s1 from s), (select install from fx), (select sat from fx))), 0::bigint,
  'a service with a deposit is never offered (I6): neither its own calendar nor the service menu');
select is((select count(*) from pg_temp.times((select s1 from s), (select duct from fx), (select sat from fx))), 0::bigint,
  '... a deposit that is a share of the price too');
select throws_ok(format('select * from pg_temp.times(%L, %s, null)', (select s1 from s), (select old_svc from fx)), 'BK008', 'service not offered',
  'an inactive service is not one to book');
select throws_ok(format('select * from pg_temp.times(%L, %s, null)', (select s1 from s), (select b_svc from fx)), 'BK008', 'service not offered',
  '... nor another client''s');

-- free times only, up to 3: the owner's list holds only the roof calendar, one hour each Saturday
update receptionist_settings set allowed_calendars = array[(select roof from fx)] where client_id = (select a from fx);
select results_eq($$ select starts_at from pg_temp.times((select s1 from s), null, (select sat from fx)) $$,
  $$ values (pg_temp.at((select sat from fx), '09:00')), (pg_temp.at((select sat from fx) + 7, '09:00')) $$,
  'fewer than three when the calendars hold fewer: free times only, never a day with none');
select public.appointment_book((select roof from fx), pg_temp.at((select sat from fx), '09:00'), p_contact => (select old from fx));
select results_eq($$ select starts_at from pg_temp.times((select s1 from s), null, (select sat from fx)) $$,
  $$ values (pg_temp.at((select sat from fx) + 7, '09:00')) $$, 'a time already booked is not offered');
update receptionist_settings set allowed_calendars = (select array[x.visit, x.menu, x.team, x.class, x.deposit, x.off, x.bcal, x.home] from fx x)
where client_id = (select a from fx);
-- Carry C345 (EN550): each time says whether its visit is at the caller's address (a customer-address calendar), so the receptionist asks
-- for the address before the read-back
select is(array(select distinct address from pg_temp.times((select s1 from s), null, (select sat from fx))), array[false],
  'C345: times on calendars with a place of their own say so');
update receptionist_settings set allowed_calendars = array[(select home from fx)] where client_id = (select a from fx);
select is(array(select distinct address from pg_temp.times((select s1 from s), null, (select sat from fx))), array[true],
  'C345: the times of a customer-address calendar say the visit is at the caller''s address');
update receptionist_settings set allowed_calendars = (select array[x.visit, x.menu, x.team, x.class, x.deposit, x.off, x.bcal, x.home] from fx x)
where client_id = (select a from fx);

-- ---------------------------------------------------------------- the session a tool runs in (C288, NI1, EN100, RC001)

select throws_ok(format('select * from pg_temp.times(%L, null, null, 0)', (select s3 from s)), 'RC023', 'This call has ended.',
  'find_times with another generation than the socket''s is refused');
select throws_ok(format('select pg_temp.book(%L, %s, %L, p_gen => 2)', (select s3 from s), (select visit from fx), pg_temp.at((select mon from fx), '15:00')),
  'RC023', 'This call has ended.', '... a booking too');
select throws_ok(format('select pg_temp.book(%L, %s, %L, p_client => %s)', (select s3 from s), (select visit from fx), pg_temp.at((select mon from fx), '15:00'),
  (select b from fx)), 'RC023', 'This call has ended.', 'another client''s session is no session');
update receptionist_sessions set key_used_at = null, socket_open_at = null where id = (select s3 from s);
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s3 from s), (select visit from fx), pg_temp.at((select mon from fx), '15:00')),
  'RC023', 'This call has ended.', 'a session no socket claimed books nothing');
select throws_ok(format('select * from pg_temp.times(%L, null, null)', (select s3 from s)), 'RC023', 'This call has ended.', '... and reads no times');
update receptionist_sessions set key_used_at = now(), kind = 'test_call' where id = (select s3 from s);
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s3 from s), (select visit from fx), pg_temp.at((select mon from fx), '15:00')),
  'RC023', 'This call has ended.', 'a test call books nothing for real (its tools are the dry run''s)');
update receptionist_sessions set kind = 'live', ended_at = now() where id = (select s3 from s);
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s3 from s), (select visit from fx), pg_temp.at((select mon from fx), '15:00')),
  'RC023', 'This call has ended.', 'an ended session books nothing');
select throws_ok(format('select * from pg_temp.times(%L, null, null, p_client => %s)', (select sz from s), (select z from fx)), 'RC023', 'This call has ended.',
  'a client in Deleted reads no times (EN100)');
select throws_ok(format('select pg_temp.book(%L, %s, %L, p_phone => ''+14155550199'', p_client => %s)', (select sz from s), (select visit from fx),
  pg_temp.at((select mon from fx), '15:00'), (select z from fx)), 'RC023', 'This call has ended.', '... and books nothing');
select throws_ok(format('select * from pg_temp.times(%L, null, null, p_client => %s)', (select sf from s), (select f from fx)), 'RC001',
  'The receptionist isn''t available for this kind of business.', 'a funding client reads no times (RC001)');
select throws_ok(format('select pg_temp.book(%L, %s, %L, p_phone => ''+14155550199'', p_client => %s)', (select sf from s), (select visit from fx),
  pg_temp.at((select mon from fx), '15:00'), (select f from fx)), 'RC001', 'The receptionist isn''t available for this kind of business.', '... and books nothing');
select throws_ok(format('select * from pg_temp.times(%L, null, null, p_client => %s)', (select sh from s), (select h from fx)), 'RC001',
  'The receptionist isn''t available for this kind of business.', 'a healthcare client (a hipaa pack) reads no times (RC001, m3)');
select throws_ok(format('select pg_temp.book(%L, %s, %L, p_phone => ''+14155550199'', p_client => %s)', (select sh from s), (select visit from fx),
  pg_temp.at((select mon from fx), '15:00'), (select h from fx)), 'RC001', 'The receptionist isn''t available for this kind of business.', '... and books nothing');
select throws_ok(format('select * from pg_temp.times(%L, null, null, p_client => %s)', (select scr from s), (select cr from fx)), 'RC001',
  'The receptionist isn''t available for this kind of business.', 'a credit-repair client reads no times (RC001, m3)');
select throws_ok(format('select pg_temp.book(%L, %s, %L, p_phone => ''+14155550199'', p_client => %s)', (select scr from s), (select visit from fx),
  pg_temp.at((select mon from fx), '15:00'), (select cr from fx)), 'RC001', 'The receptionist isn''t available for this kind of business.', '... and books nothing');
select is((select count(*) from appointments where booked_via = 'ai'), 0::bigint, 'nothing was booked by any of them');

-- ---------------------------------------------------------------- book: the session's contact

set local role service_role;
select lives_ok(format('select pg_temp.book(%L, %s, %L, %s)', (select s1 from s), (select visit from fx), pg_temp.at((select mon from fx), '10:00'), (select tune from fx)),
  'the service role books a free time of a service with a price and no deposit (EN514 Q2)');
reset role;
select is((select row(a.contact_id, a.calendar_id, a.service_id, a.assigned_user_id, a.booked_via, a.notes)::text from appointments a
           where a.calendar_id = (select visit from fx) and a.starts_at = pg_temp.at((select mon from fx), '10:00')),
  (select row(x.new, x.visit, x.tune, '11111111-1111-1111-1111-111111111111'::uuid, 'ai', null::text)::text from fx x),
  'booked for the call''s own contact, through appointment_book: booked_via ai, the calendar''s person, no notes without an address');
select is((select appointment_id from receptionist_sessions where id = (select s1 from s)),
  (select id from appointments where calendar_id = (select visit from fx) and starts_at = pg_temp.at((select mon from fx), '10:00')), 'the session holds the visit it booked');
select is(pg_temp.events('appointment.booked', (select appointment_id from receptionist_sessions where id = (select s1 from s))), 1::bigint,
  'the booking''s own event follows from appointment_book, unchanged');
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s1 from s), (select visit from fx), pg_temp.at((select mon from fx), '14:00')),
  'RC026', 'This call already booked a visit.', 'one booking a call');
select is((select count(*) from appointments where booked_via = 'ai'), 1::bigint, '... the second wrote nothing');

-- the owner's calendars only, never a deposit, a free time only
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s2 from s), (select unlisted from fx), pg_temp.at((select sat from fx), '10:00')),
  'RC024', 'That calendar isn''t on the receptionist''s list.', 'a calendar not on the owner''s list is refused');
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s2 from s), (select class from fx), pg_temp.at((select sat from fx), '10:00')),
  'RC024', 'That calendar isn''t on the receptionist''s list.', 'a class calendar is never booked, listed or not');
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s2 from s), (select off from fx), pg_temp.at((select sat from fx), '10:00')),
  'RC024', 'That calendar isn''t on the receptionist''s list.', 'nor an inactive one');
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s2 from s), (select bcal from fx), pg_temp.at((select sat from fx), '10:00')),
  'RC024', 'That calendar isn''t on the receptionist''s list.', 'nor another client''s, even on the list');
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s2 from s), (select deposit from fx), pg_temp.at((select sat from fx), '10:00')),
  'RC025', 'A visit with a deposit is booked on the booking page.', 'a calendar whose own service takes a deposit is never booked by voice (I6)');
select throws_ok(format('select pg_temp.book(%L, %s, %L, %s)', (select s2 from s), (select menu from fx), pg_temp.at((select mon from fx), '11:00'), (select install from fx)),
  'RC025', 'A visit with a deposit is booked on the booking page.', '... nor a deposit service on the service menu');
select throws_ok(format('select pg_temp.book(%L, %s, %L, %s)', (select s2 from s), (select menu from fx), pg_temp.at((select mon from fx), '11:00'), (select duct from fx)),
  'RC025', 'A visit with a deposit is booked on the booking page.', '... nor one whose deposit is a share of the price');
select throws_ok(format('select pg_temp.book(%L, %s, %L, %s)', (select s2 from s), (select visit from fx), pg_temp.at((select mon from fx), '10:00'), (select tune from fx)),
  'BK001', 'SLOT_TAKEN', 'a time taken since it was read is refused by appointment_book');
select is((select appointment_id from receptionist_sessions where id = (select s2 from s)), null, 'none of them booked anything');

-- C334: the address the caller gave goes into the appointment's notes
select lives_ok(format('select pg_temp.book(%L, %s, %L, %s, p_address => %L)', (select s2 from s), (select menu from fx), pg_temp.at((select mon from fx), '11:00'),
  (select tune from fx), E'  12 Main St,\tApt 4\u0007 '), 'a service menu books the service named');
select is((select row(notes, location_text)::text from appointments where id = (select appointment_id from receptionist_sessions where id = (select s2 from s))),
  row('Address the caller gave: 12 Main St, Apt 4', null::text)::text,
  'the address the caller gave is in the visit''s notes, where staff read it (C334), cleaned of control characters (m1); a calendar that is not the customer''s address keeps its place');
select lives_ok(format('select pg_temp.book(%L, %s, %L, p_address => %L)', (select s5 from s), (select visit from fx), pg_temp.at((select mon from fx), '16:00'),
  repeat('a', 301)), 'an address over 300 characters never refuses the booking after the yes (m1)');
select is((select notes from appointments where id = (select appointment_id from receptionist_sessions where id = (select s5 from s))),
  'Address the caller gave: ' || repeat('a', 300), '... it is cut to 300 characters');
-- C345: never with no address, as the booking page refuses it (BK005), and a refusal writes nothing
select throws_ok(format('select pg_temp.book(%L, %s, %L, p_address => %L)', (select s6 from s), (select home from fx), pg_temp.at((select mon from fx), '15:00'), ' '),
  'RC030', 'A visit at the caller''s address needs the address first.', 'C345: a customer-address calendar never books with no address (EN556 N5: its own code)');
select is((select appointment_id from receptionist_sessions where id = (select s6 from s)), null, '... and books nothing');
-- m8: a customer-address calendar's visit takes place at the address, as the booking page sets it
select lives_ok(format('select pg_temp.book(%L, %s, %L, p_address => %L)', (select s6 from s), (select home from fx), pg_temp.at((select mon from fx), '15:00'),
  '  9 Elm Rd '), 'a customer-address calendar books');
select is((select row(notes, location_text)::text from appointments where id = (select appointment_id from receptionist_sessions where id = (select s6 from s))),
  row('Address the caller gave: 9 Elm Rd', '9 Elm Rd')::text, '... and the visit''s place is the caller''s address (m8)');
-- EN548 N1: a card number across character 300 is masked before the cut, so no part of it is kept where the notes guard cannot see it
select lives_ok(format('select pg_temp.book(%L, %s, %L, p_address => %L)', (select s7 from s), (select home from fx), pg_temp.at((select mon from fx), '09:00'),
  repeat('a', 281) || ' 4111 1111 1111 1111'), 'an address with a card number across character 300 books (N1)');
select is((select array[right(notes, 16), right(location_text, 16)] from appointments
           where id = (select appointment_id from receptionist_sessions where id = (select s7 from s))),
  array['[number removed]', '[number removed]'], '... its notes and its place end with the number removed (N1)');
select ok((select translate(notes, ' -', '') !~ '[0-9]{13}' and translate(location_text, ' -', '') !~ '[0-9]{13}' from appointments
           where id = (select appointment_id from receptionist_sessions where id = (select s7 from s))),
  '... and neither holds a run of 13 or more digits, spaces and dashes dropped (N1)');

-- a session whose contact is not its call's books nothing
update receptionist_sessions set contact_id = (select new from fx) where id = (select s4 from s);
select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select s4 from s), (select visit from fx), pg_temp.at((select mon from fx), '15:00')),
  'RC021', 'The receptionist can''t change this caller''s record.', 'a session whose contact is not its call''s books nothing');

-- ---------------------------------------------------------------- book: a withheld caller's keypad number (C312, C335)

-- m6: the match first, before any import in this transaction takes the same lock
create temp table old_row as select to_jsonb(k) - 'updated_at' as j from contacts k where k.id = (select old from fx);
select lives_ok(format('select pg_temp.book(%L, %s, %L, p_phone => %L)', (select w2 from s), (select visit from fx), pg_temp.at((select mon from fx), '14:00'), '+13125550111'),
  'a number a contact holds books for that contact');
select ok(exists (select 1 from pg_locks l where l.locktype = 'advisory' and l.pid = pg_backend_pid()
                  and ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('import_contacts:' || (select a from fx), 0)),
  'the number is matched under import_contacts'' own per-client lock, so a contact made meanwhile is never written to (m6)');
select is((select row(c.contact_id, c.contact_new)::text from calls c where c.provider_call_id = 'CAW2'), (select row(x.old, false)::text from fx x),
  'a contact matched by the number typed stays one that existed before (C335)');
select is((select to_jsonb(k) - 'updated_at' from contacts k where k.id = (select old from fx)), (select j from old_row), '... and the match changed nothing on it');
select throws_ok(format('select public.receptionist_field_set(%s, %L, 1, ''contact.first_name'', ''"Mia"'')', (select a from fx), (select w2 from s)), 'RC021',
  'The receptionist can''t change this caller''s record.', '... so a caller nobody verified never writes to it');
select is((select first_name from contacts where id = (select old from fx)), 'Ann', '... Ann is unchanged');

select throws_ok(format('select pg_temp.book(%L, %s, %L)', (select w1 from s), (select visit from fx), pg_temp.at((select mon from fx), '13:00')),
  'BK005', 'a contact, or the number typed', 'a call with no contact needs the number typed');
select throws_ok(format('select pg_temp.book(%L, %s, %L, p_phone => %L)', (select w1 from s), (select visit from fx), pg_temp.at((select mon from fx), '13:00'), '+15555'),
  'BK005', 'a contact, or the number typed', '... a US phone number');
select throws_ok(format('select pg_temp.book(%L, %s, %L, p_phone => %L)', (select w1 from s), (select visit from fx), pg_temp.at((select mon from fx), '10:00'), '+14155550101'),
  'BK001', 'SLOT_TAKEN', 'a booking that fails ...');
select is((select count(*) from contacts where phone = '+14155550101') + (select count(*) from calls where provider_call_id = 'CAW1' and contact_id is not null)
          + (select count(*) from receptionist_sessions where id = (select w1 from s) and contact_id is not null), 0::bigint,
  '... makes no contact and leaves the call and the session without one');
select lives_ok(format('select pg_temp.book(%L, %s, %L, p_phone => %L)', (select w1 from s), (select visit from fx), pg_temp.at((select mon from fx), '13:00'), '+14155550101'),
  'a withheld caller books with the number typed');
select is((select row(k.phone, k.source, k.imported_at, k.first_name)::text from contacts k where k.phone = '+14155550101'),
  row('+14155550101', 'Phone call', null::timestamptz, null::text)::text, 'a number no contact holds makes a lead, as a call''s caller ID does');
select is((select row(c.contact_id, c.contact_new)::text from calls c where c.provider_call_id = 'CAW1'),
  (select row(k.id, true)::text from contacts k where k.phone = '+14155550101'), 'the call holds the contact it made, marked made by this call (C335)');
select is((select contact_id from receptionist_sessions where id = (select w1 from s)), (select id from contacts where phone = '+14155550101'),
  '... and the session too');
select is((select contact_id from appointments where id = (select appointment_id from receptionist_sessions where id = (select w1 from s))),
  (select id from contacts where phone = '+14155550101'), 'the visit is booked for it');
select is(array[pg_temp.events('contact.created', (select id from contacts where phone = '+14155550101')),
                pg_temp.events('appointment.booked', (select appointment_id from receptionist_sessions where id = (select w1 from s)))],
  array[0, 1]::bigint[], 'the lead starts no "Contact created" run, as the call''s own contact does not; the booking''s event still fires');
select is((select count(*) from activities where contact_id = (select id from contacts where phone = '+14155550101') and type = 'call'), 1::bigint,
  'the call is on the contact''s timeline, as call_record puts a call with its contact');
select is(public.receptionist_field_set((select a from fx), (select w1 from s), 1, 'contact.first_name', '"Maria"'), 'set',
  'the contact the call made takes the caller''s name (RXb-3''s rules: made by this call)');

select * from finish();
rollback;
