begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(115);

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

-- Task R5c-4 (C201, C204): staff alerts by email and text. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S, T = staff of agency 1, assigned to A   X = staff of agency 1, assigned to nothing   O = owner of agency 2 (C)
-- Client A (America/Chicago; texts by Twilio, approved; email by Gmail) and C. On A: contact ka "Kim Avery"; S's and T's schedules; the
-- personal calendar visit (S) and the round robin team (S and T). S's My calls cell +13125550190, T's +13125550191.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@example.test'),
  ('44444444-4444-4444-4444-444444444444', 's@example.test'),
  ('55555555-5555-5555-5555-555555555555', 't@example.test'),
  ('66666666-6666-6666-6666-666666666666', 'x@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'o@example.test');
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
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.u::uuid from clients c, (values ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555')) u (u)
  where c.name = 'A';
insert into messaging_settings (client_id, email_provider, sms_provider, a2p_status, a2p_provider)
  select id, 'gmail', 'twilio', 'approved', 'twilio' from clients where name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name, last_name, phone, email)
  select id, 'Kim', 'Avery', '+13125550101', 'ka@example.test' from clients where name = 'A';
set local engine.bulk = off;
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select c.id, u.u::uuid, u.n, 'America/Chicago' from clients c,
    (values ('44444444-4444-4444-4444-444444444444', 'S'), ('55555555-5555-5555-5555-555555555555', 'T')) u (u, n)
  where c.name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '00:00'::time, '24:00'::time from availability_schedules s, generate_series(0, 6) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select c.id, v.n, v.s, v.t, v.u::uuid, 60, 60, 0, 365 from clients c,
    (values ('Visit', 'visit', 'personal', '44444444-4444-4444-4444-444444444444'), ('Team', 'team', 'round_robin', null)) v (n, s, t, u)
  where c.name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k join availability_schedules s on s.client_id = k.client_id
  where k.slug = 'team' or s.owner_user_id = '44444444-4444-4444-4444-444444444444';
insert into user_call_settings (user_id, cell_e164) values
  ('44444444-4444-4444-4444-444444444444', '+13125550190'), ('55555555-5555-5555-5555-555555555555', '+13125550191');

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ka,
       (select id from calendars where slug = 'visit') as visit, (select id from calendars where slug = 'team') as team,
       date_trunc('hour', now()) + interval '3 days' as at,
       null::bigint as b1, null::bigint as b2, null::bigint as b3, null::bigint as m1;
grant select, update on fx to authenticated, service_role;

-- an appointment of A as the person in p_actor makes it (null: nobody signed in, as the booking page and the confirmation link)
create function pg_temp.book(p_calendar bigint, p_user uuid, p_at timestamptz, p_actor uuid) returns bigint language plpgsql as $$
declare v bigint;
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', p_actor, 'session_id', p_actor, 'role', 'authenticated')::text, ''), true);
  insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  values ((select a from fx), (select ka from fx), 'Diagnostic visit', p_at, p_at + interval '1 hour', p_calendar, p_user) returning id into v;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;
create function pg_temp.change(p_id bigint, p_status text, p_at timestamptz, p_actor uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', p_actor, 'session_id', p_actor, 'role', 'authenticated')::text, ''), true);
  update appointments set status = coalesce(p_status, status), starts_at = coalesce(p_at, starts_at), ends_at = coalesce(p_at, starts_at) + interval '1 hour'
  where id = p_id;
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.jobs(p_user text) returns text language sql as $$
  select coalesce(string_agg(j.channel || ':' || j.kind, ',' order by j.id), '') from private.staff_alert_jobs j where j.user_id = p_user::uuid and j.done_at is null
$$;
create function pg_temp.bell(p_user text, p_like text) returns bigint language sql as $$
  select count(*) from notifications n where n.user_id = p_user::uuid and n.text like p_like
$$;

-- ---------------------------------------------------------------- the settings table: grants and row-level security

select has_table('public', 'user_alert_settings', 'each person''s own appointment alert settings');
select is((select string_agg(x.privilege_type, ',' order by x.privilege_type) from information_schema.column_privileges x
           where x.table_schema = 'public' and x.table_name = 'user_alert_settings' and x.grantee = 'authenticated' and x.column_name = 'verified_cell'),
  'SELECT', 'a member reads their verified cell, never writes it (only a code proves it)');
select is((select string_agg(distinct x.column_name, ',' order by x.column_name) from information_schema.column_privileges x
           where x.table_schema = 'public' and x.table_name = 'user_alert_settings' and x.grantee = 'authenticated' and x.privilege_type = 'UPDATE'),
  'email_kinds,others,sms_kinds,user_id', 'a member writes the kinds and the opt-in only');
select is((select row(column_default)::text from information_schema.columns
           where table_schema = 'public' and table_name = 'user_alert_settings' and column_name = 'email_kinds'),
  row('''{booked,cancelled}''::text[]')::text, 'the default [A]: email for new bookings and cancellations');
select is(private.alert_kinds('44444444-4444-4444-4444-444444444444', 'email'), '{booked,cancelled}'::text[], 'a person with no row gets the default by email');
select is(private.alert_kinds('44444444-4444-4444-4444-444444444444', 'sms'), '{}'::text[], 'and no texts');

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$insert into user_alert_settings (user_id, email_kinds, sms_kinds) values ('44444444-4444-4444-4444-444444444444', '{booked}', '{booked,moved}')$$,
  'a person saves their own row');
select throws_ok($$update user_alert_settings set verified_cell = '+13125550199'$$, '42501', null, 'never their verified cell');
select throws_ok($$update user_alert_settings set sms_kinds = '{booked,reminder}'$$, '23514', null, 'only the five kinds');
select throws_ok($$insert into user_alert_settings (user_id) values ('55555555-5555-5555-5555-555555555555')$$, '42501', null, 'nobody else''s row');
reset role;
select is((select count(*) from user_alert_settings), 1::bigint, 'the other person''s row was refused');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1","role":"authenticated"}';
set local role authenticated;
select is_empty($$select 1 from user_alert_settings$$, 'nothing before MFA');
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is_empty($$select 1 from user_alert_settings$$, 'another person reads nothing of it');
reset role;
delete from user_alert_settings;

-- ---------------------------------------------------------------- the trigger: who is told, and what waits for email and text

update fx set b1 = pg_temp.book((select visit from fx), '44444444-4444-4444-4444-444444444444', (select at from fx), '11111111-1111-1111-1111-111111111111');
select is(pg_temp.bell('44444444-4444-4444-4444-444444444444', 'New booking: Diagnostic visit, Kim Avery, %'), 1::bigint, 'the assigned person hears of it in the app');
select is(pg_temp.jobs('44444444-4444-4444-4444-444444444444'), 'email:booked', 'and by email (the default); no text by default');
select is(pg_temp.jobs('11111111-1111-1111-1111-111111111111'), '', 'the person who made it is not told');
select is((select row(j.client_id, j.appointment_id, j.assignee, j.starts_at, j.zone)::text from private.staff_alert_jobs j limit 1),
  (select row(a, b1, true, at, 'America/Chicago')::text from fx), 'the job keeps the time and the person''s zone (their schedule''s)');

-- a person who books for themselves hears nothing; nor does anyone by email or text of a visit recorded after it happened
update fx set b2 = pg_temp.book((select visit from fx), '44444444-4444-4444-4444-444444444444', (select at from fx) + interval '1 day', '44444444-4444-4444-4444-444444444444');
select is(pg_temp.jobs('44444444-4444-4444-4444-444444444444'), 'email:booked', 'their own booking: nothing new');
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id, status)
  select a, ka, 'Diagnostic visit', at - interval '5 days', at - interval '5 days' + interval '1 hour', visit, '44444444-4444-4444-4444-444444444444', 'completed' from fx;
select set_config('request.jwt.claims', '', true);
select is(pg_temp.jobs('44444444-4444-4444-4444-444444444444'), 'email:booked', 'a visit recorded as completed: no email');
delete from private.staff_alert_jobs;

-- texts: only with the kind ticked and a cell a code proved, the cell My calls holds
insert into user_alert_settings (user_id, email_kinds, sms_kinds) values ('44444444-4444-4444-4444-444444444444', '{booked,cancelled}', '{booked,moved}');
select pg_temp.change((select b1 from fx), null, (select at from fx) + interval '2 hours', '11111111-1111-1111-1111-111111111111');
select is(pg_temp.jobs('44444444-4444-4444-4444-444444444444'), '', 'a move with moved ticked for texts, but no checked cell: nothing waits');
select is(pg_temp.bell('44444444-4444-4444-4444-444444444444', 'Appointment moved: %'), 1::bigint, 'the app still tells them');
update user_alert_settings set verified_cell = '+13125550190', verified_at = now();
select is(private.staff_cell('44444444-4444-4444-4444-444444444444'), '+13125550190', 'the checked cell is the one My calls holds');
select pg_temp.change((select b1 from fx), null, (select at from fx) + interval '3 hours', '11111111-1111-1111-1111-111111111111');
select is(pg_temp.jobs('44444444-4444-4444-4444-444444444444'), 'sms:moved', 'moved by text (ticked), not by email (not ticked)');
update user_call_settings set cell_e164 = '+13125550192' where user_id = '44444444-4444-4444-4444-444444444444';
select is(private.staff_cell('44444444-4444-4444-4444-444444444444'), null, 'a new cell on My calls is not checked yet');
update user_call_settings set cell_e164 = '+13125550190' where user_id = '44444444-4444-4444-4444-444444444444';
delete from private.staff_alert_jobs;

-- cancelled, booked again, confirmed by the booker, no-show
update user_alert_settings set email_kinds = '{booked,cancelled,moved,confirmed,no_show}', sms_kinds = '{}';
select pg_temp.change((select b1 from fx), 'cancelled', null, '11111111-1111-1111-1111-111111111111');
select pg_temp.change((select b1 from fx), 'booked', null, '11111111-1111-1111-1111-111111111111');
select pg_temp.change((select b1 from fx), 'confirmed', null, null);
select pg_temp.change((select b1 from fx), 'no_show', null, '11111111-1111-1111-1111-111111111111');
select is(pg_temp.jobs('44444444-4444-4444-4444-444444444444'), 'email:cancelled,email:again,email:confirmed,email:no_show',
  'cancelled, booked again (a new booking), confirmed by the booker and marked no-show, each by email as ticked');
select is(pg_temp.bell('44444444-4444-4444-4444-444444444444', 'Confirmed by the customer: Diagnostic visit, Kim Avery, %'), 1::bigint,
  'the booker''s confirmation is in the app too');
select pg_temp.change((select b2 from fx), 'confirmed', null, '11111111-1111-1111-1111-111111111111');
select is(pg_temp.jobs('44444444-4444-4444-4444-444444444444') || '|' || pg_temp.bell('44444444-4444-4444-4444-444444444444', 'Confirmed by the customer: %'),
  'email:cancelled,email:again,email:confirmed,email:no_show|1', 'the team''s own "confirmed" is no customer''s: nobody is told');
select is(pg_temp.bell('44444444-4444-4444-4444-444444444444', 'Marked no-show: Diagnostic visit, Kim Avery, %'), 1::bigint, 'and the no-show');
delete from private.staff_alert_jobs;

-- the calendar's other people: only when they opt in, never on a reassignment, never the one who made it
insert into user_alert_settings (user_id) values ('55555555-5555-5555-5555-555555555555'); -- T's row, the opt-in off
update fx set b3 = pg_temp.book((select team from fx), '44444444-4444-4444-4444-444444444444', (select at from fx) + interval '5 hours', null);
select is(pg_temp.jobs('55555555-5555-5555-5555-555555555555') || '|' || pg_temp.bell('55555555-5555-5555-5555-555555555555', '%'), '|0',
  'another person of the round robin hears nothing by default');
update user_alert_settings set others = true where user_id = '55555555-5555-5555-5555-555555555555';
select pg_temp.change((select b3 from fx), 'cancelled', null, null);
select is(pg_temp.jobs('55555555-5555-5555-5555-555555555555'), 'email:cancelled', 'opted in: the cancellation of a booking given to S');
select is(pg_temp.bell('55555555-5555-5555-5555-555555555555', 'Appointment cancelled: %'), 1::bigint, 'in the app as well');
select is((select assignee from private.staff_alert_jobs where user_id = '55555555-5555-5555-5555-555555555555'), false, 'marked as not theirs');
select pg_temp.change((select b3 from fx), 'booked', null, '55555555-5555-5555-5555-555555555555');
select is(pg_temp.jobs('55555555-5555-5555-5555-555555555555'), 'email:cancelled', 'T set it on again: T is not told of their own change');
select is(pg_temp.jobs('44444444-4444-4444-4444-444444444444'), 'email:booked,email:cancelled,email:again', 'S, the assigned person, is');
reset role;
update user_alert_settings set others = true where user_id = '44444444-4444-4444-4444-444444444444';
update appointments set assigned_user_id = '55555555-5555-5555-5555-555555555555' where id = (select b3 from fx);
select is(pg_temp.jobs('44444444-4444-4444-4444-444444444444'), 'email:booked,email:cancelled,email:again',
  'given to T: S is not told of it as another person of the calendar');
select is(pg_temp.jobs('55555555-5555-5555-5555-555555555555'), 'email:cancelled,email:booked', 'T hears it as a new booking');
update user_alert_settings set others = false where user_id = '44444444-4444-4444-4444-444444444444';
-- someone who no longer works on the client hears nothing, opted in or not
delete from client_assignments where user_id = '55555555-5555-5555-5555-555555555555';
select pg_temp.change((select b3 from fx), 'cancelled', null, '11111111-1111-1111-1111-111111111111');
select is(pg_temp.jobs('55555555-5555-5555-5555-555555555555'), 'email:cancelled,email:booked', 'T left the client: nothing new for T');
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'A';
delete from private.staff_alert_jobs;

-- ---------------------------------------------------------------- the staff gate, through the claim

select is(private.staff_quiet_until('America/Chicago', '2026-11-03 02:59:59+00'), null, '8:59 PM in Chicago: no wait');
select is(private.staff_quiet_until('America/Chicago', '2026-11-03 03:00:00+00'), '2026-11-03 14:00:00+00'::timestamptz, '9 PM: until 8 AM the next day [A]');
select is(private.staff_quiet_until('America/Chicago', '2026-11-03 13:59:00+00'), '2026-11-03 14:00:00+00'::timestamptz, '7:59 AM: until 8 AM');
select is(private.staff_quiet_until('America/Chicago', '2026-11-03 14:00:00+00'), null, '8 AM: no wait');

create function pg_temp.job(p_user text, p_channel text, p_kind text, p_zone text default 'America/Chicago', p_assignee boolean default true) returns bigint
language sql as $$
  insert into private.staff_alert_jobs (client_id, appointment_id, user_id, channel, kind, assignee, starts_at, zone)
  select a, b1, p_user::uuid, p_channel, p_kind, p_assignee, at, p_zone from fx returning id
$$;
-- a zone where it is daytime now (9 AM to 8 PM) and one where it is night (10 PM to 6 AM), so quiet hours decide nothing or everything
create temp table zones as
select (select z from unnest(array['Pacific/Kiritimati', 'Pacific/Auckland', 'Asia/Tokyo', 'Asia/Kolkata', 'Europe/Berlin', 'America/Sao_Paulo',
                                   'America/Chicago', 'America/Los_Angeles', 'Pacific/Honolulu']) z
        where extract(hour from now() at time zone z) between 9 and 19 limit 1) as day,
       (select z from unnest(array['Pacific/Kiritimati', 'Pacific/Auckland', 'Asia/Tokyo', 'Asia/Kolkata', 'Europe/Berlin', 'America/Sao_Paulo',
                                   'America/Chicago', 'America/Los_Angeles', 'Pacific/Honolulu']) z
        where extract(hour from now() at time zone z) between 22 and 23 or extract(hour from now() at time zone z) between 0 and 5 limit 1) as night;
grant select on zones to service_role;

update user_alert_settings set sms_kinds = '{booked,cancelled,moved,confirmed,no_show}' where user_id = '44444444-4444-4444-4444-444444444444';
-- fix round (EN494 M1): a title typed by a person (a recorded visit's) may name the customer; the words get the service, else the calendar
insert into services (client_id, name, duration_min) select a, 'Diagnostic visit', 60 from fx;
update appointments set title = 'Visit with Jane Smith, roof leak', service_id = (select id from services where name = 'Diagnostic visit')
where id = (select b1 from fx);
update appointments set title = 'Jane Smith call back' where id = (select b3 from fx);
select pg_temp.job('44444444-4444-4444-4444-444444444444', 'email', 'booked');
insert into private.staff_alert_jobs (client_id, appointment_id, user_id, channel, kind, assignee, starts_at, zone)
  select a, b3, '44444444-4444-4444-4444-444444444444', 'sms', 'booked', true, at, (select day from zones) from fx;
select pg_temp.job('44444444-4444-4444-4444-444444444444', 'sms', 'cancelled', (select night from zones));
set local role service_role;
create temp table claimed as select * from staff_alerts_claim(10);
reset role;
select is((select string_agg(channel || ':' || to_address, ',' order by job_id) from claimed), 'email:s@example.test,sms:+13125550190',
  'the email to the person''s sign-in address, the daytime text to their checked cell');
select is((select row(kind, service, business, calendar, contact_name, client_zone)::text from claimed where channel = 'email'),
  row('booked', 'Diagnostic visit', 'A', 'Visit', 'Kim Avery', 'America/Chicago')::text, 'with what the words need: the service, the business, the calendar, the customer''s name');
select is((select service from claimed where channel = 'sms'), 'Team', 'no service: the calendar''s name, never the typed title (EN494 M1)');
select ok((select bool_and(locked_until > now()) from claimed), 'each under a lease');
select is((select row(j.done_at is null, j.locked_until is null, j.due_at > now())::text from private.staff_alert_jobs j where j.kind = 'cancelled'),
  row(true, true, true)::text, 'the night text waits for 8 AM in the person''s zone');
select is((select count(*) from claimed), 2::bigint, 'and is not handed out');

-- begin, then done: one message row, staff only (no contact), never twice
set local role service_role;
update fx set m1 = staff_alert_begin((select a from fx), (select job_id from claimed where channel = 'sms'), (select locked_until from claimed where channel = 'sms'),
                                     null, 'A: New booking: Diagnostic visit, Tue at 2:00 PM. Open: http://app.example.test/x');
reset role;
select is((select row(m.contact_id, m.channel, m.direction, m.purpose, m.kind, m.status, m.provider)::text from messages m where m.id = (select m1 from fx)),
  row(null, 'sms', 'out', 'internal', 'staff_alert', 'sending', 'twilio')::text, 'the text is recorded before it goes: to staff, never a contact');
set local role service_role;
select is(staff_alert_begin((select a from fx), (select job_id from claimed where channel = 'sms'), (select locked_until from claimed where channel = 'sms'), null, 'again'),
  null, 'begun once only');
select is(staff_alert_begin((select a from fx), (select job_id from claimed where channel = 'email'), now(), 'Subject', 'Body'), null, 'not under its lease: nothing');
select throws_ok($$select staff_alert_begin((select a from fx), (select job_id from claimed where channel = 'email'), (select locked_until from claimed where channel = 'email'), null, 'Body')$$,
  '22023', null, 'an email needs its subject');
select is(staff_message_done((select a from fx), (select m1 from fx), 'sent', 'SM' || repeat('a', 32), null), true, 'the text went');
select is(staff_message_done((select a from fx), (select m1 from fx), 'sent', 'SM' || repeat('b', 32), null), false, 'its outcome is kept once');
reset role;
select is((select row(m.status, m.provider_id)::text from messages m where m.id = (select m1 from fx)), row('sent', 'SM' || repeat('a', 32))::text, 'sent, with the provider''s id');
select is((select row(j.done_at is not null, j.code)::text from private.staff_alert_jobs j where j.message_id = (select m1 from fx)), row(true, null)::text, 'the job is done');

-- a begun job whose outcome was lost: never sent again
set local role service_role;
select staff_alert_begin((select a from fx), (select job_id from claimed where channel = 'email'), (select locked_until from claimed where channel = 'email'), 'New booking',
                         'Body', 'Body without the customer');
reset role;
select is((select m.body from private.staff_alert_jobs j join messages m on m.id = j.message_id where j.id = (select job_id from claimed where channel = 'email')),
  'Body without the customer', 'the stored copy is the one given, not the sent body (EN494 M5)');
update private.staff_alert_jobs set locked_until = now() - interval '1 second' where id = (select job_id from claimed where channel = 'email');
set local role service_role;
select is_empty($$select * from staff_alerts_claim(10)$$, 'claimed again after its lease: not handed out');
reset role;
select is((select row(m.status, j.code)::text from private.staff_alert_jobs j join messages m on m.id = j.message_id where j.id = (select job_id from claimed where channel = 'email')),
  row('unknown', 'SEND_UNKNOWN')::text, 'its message is unknown, the job done');
delete from private.staff_alert_jobs;

-- what the gate refuses, each recorded on the job
create function pg_temp.refused(p_job bigint) returns text language plpgsql as $$
begin
  set local role service_role;
  perform staff_alerts_claim(10);
  reset role;
  return (select coalesce(code, case when done_at is null and due_at > now() then 'WAITS' end, 'HANDED_OUT') from private.staff_alert_jobs where id = p_job);
end $$;
select is(pg_temp.refused(pg_temp.job('55555555-5555-5555-5555-555555555555', 'sms', 'booked', (select day from zones))), 'TURNED_OFF', 'a kind the person does not text');
update user_alert_settings set sms_kinds = '{booked}' where user_id = '55555555-5555-5555-5555-555555555555';
select is(pg_temp.refused(pg_temp.job('55555555-5555-5555-5555-555555555555', 'sms', 'booked', (select day from zones))), 'NO_VERIFIED_PHONE',
  'a person with no checked cell gets no text');
update user_alert_settings set others = false where user_id = '55555555-5555-5555-5555-555555555555';
select is(pg_temp.refused(pg_temp.job('55555555-5555-5555-5555-555555555555', 'email', 'booked', 'America/Chicago', false)), 'TURNED_OFF',
  'another person''s booking after they turned the opt-in off');
select is(pg_temp.refused(pg_temp.job('66666666-6666-6666-6666-666666666666', 'email', 'booked')), 'NOT_A_MEMBER', 'a person who no longer works on the client');
insert into private.sms_suppressions (client_id, phone_sha256, source) select a, private.phone_hash('+13125550190'), 'stop' from fx;
select is(pg_temp.refused(pg_temp.job('44444444-4444-4444-4444-444444444444', 'sms', 'booked', (select day from zones))), 'OPTED_OUT', 'a cell that texted STOP');
delete from private.sms_suppressions;
update messaging_settings set a2p_status = 'submitted' where client_id = (select a from fx);
select is(pg_temp.refused(pg_temp.job('44444444-4444-4444-4444-444444444444', 'sms', 'booked', (select day from zones))), 'A2P_NOT_APPROVED', 'texting not approved yet');
update messaging_settings set a2p_status = 'approved', sms_provider = 'ghl', a2p_provider = 'ghl' where client_id = (select a from fx);
select is(pg_temp.refused(pg_temp.job('44444444-4444-4444-4444-444444444444', 'sms', 'booked', (select day from zones))), 'SMS_NOT_FOR_TEAM',
  'texting through a provider that texts contacts only');
update messaging_settings set sms_provider = 'twilio', a2p_provider = 'twilio' where client_id = (select a from fx);
insert into clients (agency_id, name, timezone, pack_key) select agency_id, 'F', 'America/Chicago', 'funding' from clients where name = 'A';
insert into messaging_settings (client_id, email_provider, sms_provider, a2p_status, a2p_provider)
  select id, 'gmail', 'twilio', 'approved', 'twilio' from clients where name = 'F';
-- Ruling EN962 (F2-N): a funding account may text through its own Twilio, so it texts its team too; credit repair still cannot
select is(private.staff_texts_off((select id from clients where name = 'F')), null, 'a funding client texting through Twilio texts the team (EN962)');
insert into clients (agency_id, name, timezone, pack_key) select agency_id, 'R', 'America/Chicago', 'credit-repair' from clients where name = 'A';
insert into messaging_settings (client_id, email_provider, sms_provider, a2p_status, a2p_provider)
  select id, 'gmail', 'twilio', 'approved', 'twilio' from clients where name = 'R';
select is(private.staff_texts_off((select id from clients where name = 'R')), 'SMS_NOT_FOR_TEAM', 'a credit-repair client sends no texts to the team');
insert into private.email_suppressions (client_id, email_sha256, source) select a, private.email_hash('s@example.test'), 'bounce' from fx;
select is(pg_temp.refused(pg_temp.job('44444444-4444-4444-4444-444444444444', 'email', 'booked')), 'EMAIL_BOUNCED', 'an address that bounced for good');
delete from private.email_suppressions;
update messaging_settings set email_provider = null where client_id = (select a from fx);
select is(pg_temp.refused(pg_temp.job('44444444-4444-4444-4444-444444444444', 'email', 'booked')), 'NO_EMAIL_SENDER', 'no email sender');
update messaging_settings set email_provider = 'gmail' where client_id = (select a from fx);
update agencies set is_demo = true where name = 'agency-1';
select is(pg_temp.refused(pg_temp.job('44444444-4444-4444-4444-444444444444', 'email', 'booked')), 'DEMO', 'a demo agency: nothing goes');
update agencies set is_demo = false where name = 'agency-1';
-- fix round (EN494 M6, EN496 R1): a text held through the night is checked again at 8 AM, against the booking as it is then
create function pg_temp.held(p_user text, p_appointment bigint, p_kind text, p_created interval, p_assignee boolean default true) returns bigint
language sql as $$
  insert into private.staff_alert_jobs (client_id, appointment_id, user_id, channel, kind, assignee, starts_at, zone, created_at, due_at)
  select a.client_id, a.id, p_user::uuid, 'sms', p_kind, p_assignee, a.starts_at, (select day from zones), now() - p_created, now()
  from appointments a where a.id = p_appointment returning id
$$;
-- a booking of S's that M made (its own jobs taken away, so only the held one is in play)
create function pg_temp.visit(p_at timestamptz) returns bigint language plpgsql as $$
declare v bigint;
begin
  v := pg_temp.book((select visit from fx), '44444444-4444-4444-4444-444444444444', p_at, '11111111-1111-1111-1111-111111111111');
  delete from private.staff_alert_jobs where appointment_id = v;
  return v;
end $$;
-- a change after the held job that made no job of its own for this channel (the person does not text that kind): the jobs it made go
create function pg_temp.unseen(p_held bigint, p_change text) returns bigint language plpgsql as $$
begin
  execute p_change;
  delete from private.staff_alert_jobs x where x.appointment_id = (select appointment_id from private.staff_alert_jobs where id = p_held) and x.id > p_held;
  return p_held;
end $$;
update user_alert_settings set sms_kinds = '{booked,cancelled,moved,confirmed,no_show}', others = true where user_id = '44444444-4444-4444-4444-444444444444';
create temp table v as select pg_temp.visit((select at from fx) + interval '1 day') as v1, pg_temp.visit((select at from fx) + interval '1 day 2 hours') as v2,
  pg_temp.visit((select at from fx) + interval '1 day 4 hours') as v3, pg_temp.visit((select at from fx) + interval '1 day 6 hours') as v4,
  pg_temp.visit((select at from fx) + interval '1 day 8 hours') as v5, pg_temp.visit((select at from fx) + interval '1 day 10 hours') as v6,
  pg_temp.visit(date_trunc('hour', now()) - interval '1 hour') as ended, pg_temp.visit(now() - interval '30 minutes') as under_way;
select is(pg_temp.refused(pg_temp.held('44444444-4444-4444-4444-444444444444', (select v1 from v), 'booked', interval '9 hours')), 'HANDED_OUT',
  'a held text the booking still matches, with nothing newer, goes at 8 AM');
create temp table older as select pg_temp.held('44444444-4444-4444-4444-444444444444', (select v2 from v), 'booked', interval '10 hours') as id;
select pg_temp.held('44444444-4444-4444-4444-444444444444', (select v2 from v), 'booked', interval '9 hours');
select is(pg_temp.refused((select id from older)), 'SUPERSEDED', 'a held text a newer job of that booking replaced');
select is(pg_temp.refused(pg_temp.unseen(pg_temp.held('44444444-4444-4444-4444-444444444444', (select v3 from v), 'booked', interval '9 hours'),
                                         format('update appointments set status = %L where id = %s', 'cancelled', (select v3 from v)))), 'SUPERSEDED',
  'EN496 R1: a held new booking, cancelled overnight with no cancel job of its own');
select is(pg_temp.refused(pg_temp.unseen(pg_temp.held('44444444-4444-4444-4444-444444444444', (select v4 from v), 'booked', interval '9 hours'),
                                         format('update appointments set starts_at = starts_at + interval %L, ends_at = ends_at + interval %L where id = %s', '1 hour', '1 hour', (select v4 from v)))),
  'SUPERSEDED', 'EN496 R1: a held new booking, moved overnight with no move job: its time is not the booking''s');
select is(pg_temp.refused(pg_temp.unseen(pg_temp.held('44444444-4444-4444-4444-444444444444', (select v5 from v), 'booked', interval '9 hours'),
                                         format('update appointments set assigned_user_id = %L where id = %s', '55555555-5555-5555-5555-555555555555', (select v5 from v)))),
  'SUPERSEDED', 'EN496 R1: a held new booking, given to someone else overnight');
select is(pg_temp.refused(pg_temp.held('44444444-4444-4444-4444-444444444444', (select v6 from v), 'cancelled', interval '9 hours')), 'SUPERSEDED',
  'EN496 R1: a held cancellation of a booking that is on (set on again)');
select is(pg_temp.refused(pg_temp.held('44444444-4444-4444-4444-444444444444', (select v6 from v), 'no_show', interval '9 hours')), 'SUPERSEDED',
  'EN496 R1: a held no-show of a booking not marked no-show');
select is(pg_temp.refused(pg_temp.held('44444444-4444-4444-4444-444444444444', (select ended from v), 'booked', interval '9 hours')), 'SUPERSEDED',
  'a held text whose visit has ended (EN496: the end, not the start)');
select is(pg_temp.refused(pg_temp.held('44444444-4444-4444-4444-444444444444', (select under_way from v), 'booked', interval '9 hours')), 'HANDED_OUT',
  'a held text whose visit is under way still goes');
select is(pg_temp.refused(pg_temp.unseen(pg_temp.held('44444444-4444-4444-4444-444444444444', (select ended from v), 'no_show', interval '8 hours'),
                                         format('update appointments set status = %L where id = %s', 'no_show', (select ended from v)))), 'HANDED_OUT',
  'a held no-show still goes after its visit''s end');
create temp table pair as select pg_temp.job('44444444-4444-4444-4444-444444444444', 'sms', 'booked', (select day from zones)) as first;
select pg_temp.job('44444444-4444-4444-4444-444444444444', 'sms', 'moved', (select day from zones));
select is(pg_temp.refused((select first from pair)), 'HANDED_OUT', 'a text never held goes though a newer one follows: it said what was just true');
select is(pg_temp.refused(pg_temp.held('44444444-4444-4444-4444-444444444444', (select b3 from fx), 'cancelled', interval '9 hours', false)), 'HANDED_OUT',
  'someone else''s booking on a calendar the person is still on');
delete from calendar_members where calendar_id = (select team from fx) and user_id = '44444444-4444-4444-4444-444444444444';
select is(pg_temp.refused(pg_temp.held('44444444-4444-4444-4444-444444444444', (select b3 from fx), 'cancelled', interval '9 hours', false)), 'SUPERSEDED',
  'someone else''s booking on a calendar the person has left');
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k join availability_schedules s on s.client_id = k.client_id
  where k.slug = 'team' and s.owner_user_id = '44444444-4444-4444-4444-444444444444';
update user_alert_settings set others = false where user_id = '44444444-4444-4444-4444-444444444444';
update private.staff_alert_jobs set tries = 5 where done_at is null;
select is(pg_temp.refused(pg_temp.job('44444444-4444-4444-4444-444444444444', 'email', 'booked')), 'HANDED_OUT', 'a due email is handed out');
update private.staff_alert_jobs set tries = 5, locked_until = null where done_at is null;
select is((select pg_temp.refused(max(id)) from private.staff_alert_jobs), 'TRIES', 'one claimed 5 times with no outcome gives up');
delete from private.staff_alert_jobs;

-- ---------------------------------------------------------------- checking a cell

set local role service_role;
select is(staff_cell_code_make((select a from fx), '11111111-1111-1111-1111-111111111111', '123456', 'Your code: [code]') ->> 'refused', 'NO_CELL',
  'no cell on My calls');
select is(staff_cell_code_make((select c from fx), '44444444-4444-4444-4444-444444444444', '123456', 'Your code: [code]') ->> 'refused', 'NOT_A_MEMBER',
  'a client the person does not work on');
select throws_ok($$select staff_cell_code_make((select a from fx), '44444444-4444-4444-4444-444444444444', '123456', 'Your code: 123456')$$,
  '22023', null, 'the stored copy never holds the code');
update fx set m1 = (staff_cell_code_make((select a from fx), '55555555-5555-5555-5555-555555555555', '424242', 'Your code: [code]') ->> 'message_id')::bigint;
select is(staff_cell_code_make((select a from fx), '55555555-5555-5555-5555-555555555555', '434343', 'Your code: [code]') ->> 'refused', 'TOO_SOON',
  'one code a minute [A]');
reset role;
update private.staff_cell_codes set sent_at = now() - interval '2 minutes', sends = 5 where user_id = '55555555-5555-5555-5555-555555555555';
set local role service_role;
select is(staff_cell_code_make((select a from fx), '55555555-5555-5555-5555-555555555555', '434343', 'Your code: [code]') ->> 'refused', 'TOO_MANY',
  'and 5 a day [A]');
reset role;
update private.staff_cell_codes set sends = 1 where user_id = '55555555-5555-5555-5555-555555555555';
update agencies set is_demo = true where name = 'agency-1';
set local role service_role;
select is(staff_cell_code_make((select a from fx), '44444444-4444-4444-4444-444444444444', '434343', 'Your code: [code]') ->> 'refused', 'DEMO',
  'a demo business texts no code');
reset role;
update agencies set is_demo = false where name = 'agency-1';
insert into private.sms_suppressions (client_id, phone_sha256, source) select a, private.phone_hash('+13125550190'), 'stop' from fx;
set local role service_role;
select is(staff_cell_code_make((select a from fx), '44444444-4444-4444-4444-444444444444', '434343', 'Your code: [code]') ->> 'refused', 'OPTED_OUT',
  'nor to a cell that texted STOP');
reset role;
delete from private.sms_suppressions;
set local role service_role;
reset role;
select is((select row(m.contact_id, m.channel, m.purpose, m.kind, m.status, m.body)::text from messages m where m.id = (select m1 from fx)),
  row(null, 'sms', 'internal', 'staff_code', 'sending', 'Your code: [code]')::text, 'the code''s text is recorded without the code');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal1","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select staff_cell_verify('424242')$$, '42501', null, 'never before MFA');
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is(staff_cell_verify('000000'), false, 'a wrong code');
select is((select (my_alerts((select a from fx)) ->> 'verified')::boolean), false, 'not checked yet');
select is(staff_cell_verify('424242'), true, 'the code texted');
select is(my_alerts((select a from fx)) - 'email' - 'sms',
  '{"cell": "+13125550191", "others": false, "verified": true, "texts_off": null, "opted_out": false}'::jsonb, 'Settings reads the cell as checked, and whether the business texts the team');
reset role;
insert into private.sms_suppressions (client_id, phone_sha256, source) select a, private.phone_hash('+13125550191'), 'stop' from fx;
set local role authenticated;
select is((my_alerts((select a from fx)) ->> 'opted_out')::boolean, true, 'after STOP, Settings says so (EN494 M3)');
reset role;
delete from private.sms_suppressions;
set local role authenticated;
select is(staff_cell_verify('424242'), false, 'a code works once');
reset role;
select is((select verified_cell from user_alert_settings where user_id = '55555555-5555-5555-5555-555555555555'), '+13125550191', 'the cell it proved');
-- fix round (EN494 M8): a checked code keeps the day's count, so 5 a day holds across checks
update private.staff_cell_codes set sent_at = now() - interval '2 minutes', sends = 5 where user_id = '55555555-5555-5555-5555-555555555555';
set local role service_role;
select is(staff_cell_code_make((select a from fx), '55555555-5555-5555-5555-555555555555', '454545', 'Your code: [code]') ->> 'refused', 'TOO_MANY',
  'the day''s count outlives a checked code');
reset role;
delete from private.staff_cell_codes where user_id = '55555555-5555-5555-5555-555555555555';
update private.staff_cell_codes set sent_at = now() - interval '2 minutes';
set local role service_role;
select staff_cell_code_make((select a from fx), '44444444-4444-4444-4444-444444444444', '515151', 'Your code: [code]');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is(array[staff_cell_verify('1'), staff_cell_verify('2'), staff_cell_verify('3'), staff_cell_verify('4'), staff_cell_verify('5'), staff_cell_verify('515151')],
  array[false, false, false, false, false, false], 'after 5 wrong tries [A] even the right code fails');
reset role;
update private.staff_cell_codes set tries = 0, expires_at = now() - interval '1 second';
set local role authenticated;
select is(staff_cell_verify('515151'), false, 'an expired code fails');
reset role;
update private.staff_cell_codes set expires_at = now() + interval '5 minutes';
update user_call_settings set cell_e164 = '+13125550193' where user_id = '44444444-4444-4444-4444-444444444444';
set local role authenticated;
select is(staff_cell_verify('515151'), false, 'a code for a cell My calls no longer holds fails');
select is((select my_alerts((select a from fx)) ->> 'texts_off'), null, 'the business texts the team');
reset role;
update agencies set is_demo = true where name = 'agency-1';
set local role authenticated;
select is((select my_alerts((select a from fx)) ->> 'texts_off'), 'DEMO', 'a demo business does not: Settings says so');
select throws_ok($$select my_alerts((select c from fx))$$, '42501', null, 'another agency''s client: not found');
reset role;
update agencies set is_demo = false where name = 'agency-1';

-- ---------------------------------------------------------------- I1: a reply from a staff member's checked cell (EN494)

update user_call_settings set cell_e164 = '+13125550190' where user_id = '44444444-4444-4444-4444-444444444444';

set local role service_role;
select is(array[staff_cell_of_client((select a from fx), '+13125550190'), staff_cell_of_client((select a from fx), '+13125550191'),
                staff_cell_of_client((select a from fx), '+13125550101'), staff_cell_of_client((select c from fx), '+13125550190')],
  array[true, true, false, false], 'the checked cell of someone on the client; never a customer''s number, nor another client''s person');
reset role;
delete from client_assignments where user_id = '55555555-5555-5555-5555-555555555555';
set local role service_role;
select is(staff_cell_of_client((select a from fx), '+13125550191'), false, 'nor a person who left the client');
reset role;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'A';
update user_call_settings set cell_e164 = '+13125550194' where user_id = '44444444-4444-4444-4444-444444444444';
set local role service_role;
select is(staff_cell_of_client((select a from fx), '+13125550190'), false, 'EN496 R3: nor a checked cell My calls no longer holds');
reset role;
update user_call_settings set cell_e164 = '+13125550190' where user_id = '44444444-4444-4444-4444-444444444444';

-- ---------------------------------------------------------------- grants

select is((select string_agg(p.proname || ':' || array_to_string(array(select g.rolname from aclexplode(p.proacl) x join pg_roles g on g.oid = x.grantee
                                                                      where g.rolname in ('anon', 'authenticated', 'service_role') order by g.rolname), '+'),
                             ',' order by p.proname)
           from pg_proc p where p.pronamespace = 'public'::regnamespace
             and p.proname in ('staff_alerts_claim', 'staff_alert_begin', 'staff_message_done', 'staff_cell_code_make', 'staff_cell_verify', 'my_alerts', 'staff_cell_of_client')),
  'my_alerts:authenticated,staff_alert_begin:service_role,staff_alerts_claim:service_role,staff_cell_code_make:service_role,staff_cell_of_client:service_role,staff_cell_verify:authenticated,staff_message_done:service_role',
  'the claim, the begin, the outcome and the code are the service role''s; a person checks their own code and reads their own settings');
select is((select count(*) from pg_proc p where p.pronamespace = 'private'::regnamespace
             and p.proname in ('alert_kinds', 'staff_cell', 'staff_quiet_until', 'staff_texts_off', 'staff_alert_gate')
             and array_to_string(p.proconfig, ',') = 'search_path=""' and not has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('service_role', p.oid, 'execute')), 5::bigint, 'the helpers: search_path empty, nobody else runs them');

-- ---------------------------------------------------------------- C204: the confirmation link by both ways

update fx set b2 = pg_temp.book((select visit from fx), '44444444-4444-4444-4444-444444444444', (select at from fx) + interval '10 hours', null);
insert into private.booking_confirms (appointment_id, client_id, token_hash, expires_at) select b2, a, sha256('c204'), at from fx;
set local role service_role;
select lives_ok($$select booking_confirm_sent((select a from fx), (select b2 from fx), 'both', null)$$, 'the link went by email and by text');
reset role;
select is((select sent_via from private.booking_confirms where appointment_id = (select b2 from fx)), 'both', 'recorded as both');

select * from finish();
rollback;
