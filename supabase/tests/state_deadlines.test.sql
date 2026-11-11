begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(92);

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

-- State deadlines (engine Task 90): state_deadlines_due lists each funding client's dated state duties until a registration marks them
-- done; the hourly job alerts every owner 60, 30 and 7 days before, once per mark and owner, and makes one task for the first owner.
-- Fixtures (superuser; rolled back at the end), clients created on 2026-10-13, the day before the dates the tests read as today (back-dated,
-- EF10; a fixed day, so a yearly date missed since then is the same whatever day the file runs):
-- M, M3 = owners of agency 1 (M first)   S = staff of agency 1, assigned to A   M2 = owner of agency 2
-- A, B = funding clients of agency 1   P = a client of agency 1 with no pack   C = a funding client of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner', 1),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'owner', 2),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff', 3),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner', 4)) v (n, u, r, o) on v.n = a.name
  order by v.o;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.c, v.p, 'America/Chicago', '2026-10-13 17:00:00+00' from agencies a
  join (values ('agency-1', 'A', 'funding'), ('agency-1', 'B', 'funding'), ('agency-1', 'P', null), ('agency-2', 'C', 'funding')) v (n, c, p) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from clients where name = 'P') as p, (select id from clients where name = 'C') as c;
grant select on fx to authenticated;

create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- the deadlines of a client as "STATE due_on", soonest first
create function pg_temp.due(p_client bigint, p_today date) returns text[] language sql as $$
  select coalesce(array_agg(d.state || ' ' || d.due_on order by d.due_on, d.state), '{}') from public.state_deadlines_due(p_client, p_today) d;
$$;
-- the deadline alerts of client B
create function pg_temp.alerts() returns text[] language sql as $$
  select coalesce(array_agg(n.engine_key || ' ' || n.text order by n.engine_key), '{}') from public.notifications n
  where n.client_id = (select b from fx) and n.engine_key like 'deadline:%';
$$;

-- ---------------------------------------------------------------- the reference rows and the job

select is((select count(*) from private.state_deadlines), 5::bigint, 'five dated duties, as in state-rules.json');
select is((select due_on from private.state_deadlines where state = 'TX'), '2026-12-31'::date, 'Texas: register by 2026-12-31');
-- Task F1-2j (ruling EN757, C481; Renan: remove the state deadline cards): the hourly job is unscheduled, so nothing alerts or makes a
-- task any more; the function, the tables and their rows stay, and the cases below run it by hand
select is((select count(*) from cron.job where jobname = 'state-deadlines'), 0::bigint, 'C481: the deadline job is no longer scheduled');

-- ---------------------------------------------------------------- the list, until done

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is(pg_temp.due((select a from fx), '2026-10-14'), array['TX 2026-12-31', 'CA 2027-03-15'],
  'a funding client owes Texas''s registration and California''s report; the renewals wait for a registration');
select is((select what || ' | ' || source_url from state_deadlines_due((select a from fx), '2026-10-14') where state = 'TX'),
  'register your business with the state | https://occc.texas.gov/industry/regulated-lenders/commercial-sales-based-finance/',
  'each line has its words and its official source');
select throws_ok($$select * from private.state_deadlines$$, '42501', null, 'the reference rows are read only through state_deadlines_due');
select is((select count(*) from state_deadlines_due(null, '2026-10-14')), 4::bigint, 'an owner sees the lines of every funding client of the agency');
select is(pg_temp.due((select p from fx), '2026-10-14'), '{}'::text[], 'a client with no funding pack owes none');
select is(pg_temp.due((select c from fx), '2026-10-14'), '{}'::text[], 'another agency''s client is not listed');

select lives_ok($$insert into registrations (client_id, state, kind, status) select a, 'TX', 'sales_based_broker', 'active' from fx$$,
  'an owner marks Texas done by recording the registration');
select is(pg_temp.due((select a from fx), '2026-10-14'), array['CA 2027-03-15'], 'Texas is no longer listed');
select is((select updated_by from registrations where client_id = (select a from fx) and state = 'TX'), '11111111-1111-1111-1111-111111111111'::uuid,
  'the record says who marked it, from the session');
select is(pg_temp.due((select a from fx), '2027-02-01'), array['CA 2027-03-15'], 'and stays done after its date');

-- a renewal is listed while the client holds the registration, until its renewal date is past this year's
select lives_ok($$insert into registrations (client_id, state, kind, status) select a, 'VA', 'sales_based_broker', 'active' from fx$$,
  'a Virginia registration is recorded with no renewal date');
select is(pg_temp.due((select a from fx), '2026-10-14'), array['CA 2027-03-15', 'VA 2027-09-15'], 'its yearly fee is due by next Sept 15');
update registrations set renews_on = '2028-09-15' where client_id = (select a from fx) and state = 'VA';
select is(pg_temp.due((select a from fx), '2026-10-14'), array['CA 2027-03-15'], 'marked done for 2027: renews 2028-09-15');
select is(pg_temp.due((select a from fx), '2027-09-16'), array['CA 2027-03-15', 'VA 2028-09-15'],
  'a year on, the 2028 fee is due; California''s missed 2027 report stays due with its own date (C26)');
update registrations set status = 'lapsed', renews_on = null where client_id = (select a from fx) and state = 'VA';
select is(pg_temp.due((select a from fx), '2026-10-14'), array['CA 2027-03-15'], 'a lapsed registration has no renewal to remind');
select lives_ok($$insert into registrations (client_id, state, kind, status, renews_on) select a, 'CA', 'annual_report', 'active', '2028-03-15' from fx$$,
  'California''s report is recorded as filed for 2027');
select is(pg_temp.due((select a from fx), '2026-10-14'), '{}'::text[], 'nothing is left for A');
update registrations set status = 'lapsed' where client_id = (select a from fx) and state = 'TX';
select is(pg_temp.due((select a from fx), '2026-10-14'), array['TX 2026-12-31'], 'a lapsed Texas registration is not done');
reset role;

-- staff read the lines of their clients but cannot mark them done; no MFA, no lines
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is(pg_temp.due((select a from fx), '2026-10-14'), array['TX 2026-12-31'], 'staff assigned to A see its lines');
select throws_ok($$insert into registrations (client_id, state, kind, status) select b, 'TX', 'sales_based_broker', 'active' from fx$$,
  '42501', null, 'staff cannot mark a deadline done');
select is(pg_temp.due((select b from fx), '2026-10-14'), '{}'::text[],
  'nor any line of a client not assigned to them (C24: the lines are worked out only for the clients the caller reaches)');
reset role;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select is((select count(*) from state_deadlines_due(null, '2026-10-14')), 0::bigint, 'without MFA, no lines');
reset role;

-- ---------------------------------------------------------------- a missed yearly date stays due (C26)

-- The owner's session for the reads; the writes run as the superuser (reset role keeps the session's claims).
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
reset role;
select is(pg_temp.due((select b from fx), '2027-03-15'), array['TX 2026-12-31', 'CA 2027-03-15'], 'on the day, California''s report is due today');
select is(pg_temp.due((select b from fx), '2027-03-16'), array['TX 2026-12-31', 'CA 2027-03-15'],
  'one day after the missed date it is still due with that date (Past due), not next year''s');
select is(pg_temp.due((select b from fx), '2028-01-10'), array['TX 2026-12-31', 'CA 2027-03-15'], 'nor does it roll on at the new year');
-- fix round 1, M-2(a): while 2027's report stays missed, the job still alerts for 2028's (removed again so the alert tests below start clean)
select is(private.state_deadline_alerts('2028-01-15', (select b from fx)), 2,
  'while 2027''s report stays missed, the 2028 one still gets its 60-day alert to each owner');
select is((select array_agg(engine_key) from tasks where client_id = (select b from fx) and engine_key like 'deadline:%'),
  array['deadline:CA:annual_report:2028-03-15'], 'and its task');
delete from notifications where client_id = (select b from fx) and engine_key like 'deadline:%';
delete from tasks where client_id = (select b from fx) and engine_key like 'deadline:%';
insert into registrations (client_id, state, kind, status, created_at) select b, 'VA', 'sales_based_broker', 'active', '2027-09-20 17:00:00+00' from fx;
select is(pg_temp.due((select b from fx), '2027-09-21'), array['TX 2026-12-31', 'CA 2027-03-15', 'VA 2028-09-15'],
  'a Virginia registration recorded after this year''s fee date owes next year''s');
delete from registrations where client_id = (select b from fx) and state = 'VA';
insert into registrations (client_id, state, kind, status, created_at) select b, 'VA', 'sales_based_broker', 'active', '2026-10-13 17:00:00+00' from fx;
select is(pg_temp.due((select b from fx), '2027-09-21'), array['TX 2026-12-31', 'CA 2027-03-15', 'VA 2027-09-15'],
  'one held since before the date and not renewed is past due with that date');
-- fix round 1, M-2(b): the first time a Virginia registration was recorded counts, not the current record's
delete from registrations where client_id = (select b from fx) and state = 'VA';
insert into registrations (client_id, state, kind, status, created_at) select b, 'VA', 'sales_based_broker', 'active', '2027-09-20 17:00:00+00' from fx;
select is(pg_temp.due((select b from fx), '2027-09-21'), array['TX 2026-12-31', 'CA 2027-03-15', 'VA 2027-09-15'],
  'deleted and recorded again after the date, it is still past due with that date');
update registrations set status = 'lapsed' where client_id = (select b from fx) and state = 'VA';
select is(pg_temp.due((select b from fx), '2027-09-21'), array['TX 2026-12-31', 'CA 2027-03-15'], 'until the registration lapses');
delete from registrations where client_id = (select b from fx) and state = 'VA';

-- ---------------------------------------------------------------- alerts at 60, 30 and 7 days (B owes Texas and California)

select is(private.state_deadline_alerts('2026-10-31', (select b from fx)), 0, '61 days before: no alert');
select is(private.state_deadline_alerts('2026-11-01', (select b from fx)), 2, '60 days before: one alert to each owner');
select is(private.state_deadline_alerts('2026-11-01', (select b from fx)) + private.state_deadline_alerts('2026-11-15', (select b from fx)), 0,
  'the same mark again, and days between marks: nothing (keys dedupe per user)');
select is(private.state_deadline_alerts('2026-12-01', (select b from fx)) + private.state_deadline_alerts('2026-12-24', (select b from fx))
          + private.state_deadline_alerts('2026-12-30', (select b from fx)), 4, 'the 30-day and the 7-day marks: one more alert each per owner');
select is(pg_temp.alerts(), array[
  'deadline:TX:sales_based_broker:2026-12-31:30:11111111-1111-1111-1111-111111111111 Texas: register your business with the state by Dec 31, 2026. 30 days left.',
  'deadline:TX:sales_based_broker:2026-12-31:30:55555555-5555-5555-5555-555555555555 Texas: register your business with the state by Dec 31, 2026. 30 days left.',
  'deadline:TX:sales_based_broker:2026-12-31:60:11111111-1111-1111-1111-111111111111 Texas: register your business with the state by Dec 31, 2026. 60 days left.',
  'deadline:TX:sales_based_broker:2026-12-31:60:55555555-5555-5555-5555-555555555555 Texas: register your business with the state by Dec 31, 2026. 60 days left.',
  'deadline:TX:sales_based_broker:2026-12-31:7:11111111-1111-1111-1111-111111111111 Texas: register your business with the state by Dec 31, 2026. 7 days left.',
  'deadline:TX:sales_based_broker:2026-12-31:7:55555555-5555-5555-5555-555555555555 Texas: register your business with the state by Dec 31, 2026. 7 days left.'],
  'six alerts in words, linking nowhere else than the client');
select is((select array_agg(title || ' | ' || assignee_user_id || ' | ' || (due_at at time zone 'America/Chicago')) from tasks
           where client_id = (select b from fx) and engine_key like 'deadline:%'),
  array['Texas: register your business with the state by Dec 31, 2026 | 11111111-1111-1111-1111-111111111111 | 2026-12-31 17:00:00'],
  'one task for the first owner, due that day');

-- ---------------------------------------------------------------- does not apply (ruling EN196)

select is((select applies_to from private.state_deadlines where state = 'TX'),
  'Only for businesses that broker sales-based financing, such as merchant cash advances.', 'the Texas line says whom it covers (M1)');
select throws_ok($$insert into private.state_deadlines (state, state_name, kind, what, every_year, source_url)
  values ('NY', 'New York', 'commercial_broker', 'x', '02-29', 'https://example.gov/')$$, '23514', null, 'a yearly 02-29 is refused (M4)');
select throws_ok($$insert into private.state_deadlines (state, state_name, kind, what, every_year, source_url)
  values ('NY', 'New York', 'commercial_broker', 'x', '04-31', 'https://example.gov/')$$, '23514', null, 'a yearly 04-31 is refused (M4)');

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select state_deadline_skip((select a from fx), 'TX', 'sales_based_broker', true)$$, 'CR007', null,
  'staff cannot say a deadline does not apply');
reset role;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select throws_ok($$select state_deadline_skip((select a from fx), 'TX', 'sales_based_broker', true)$$, '42501', null, 'nor an owner without MFA');
reset role;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select state_deadline_skip((select p from fx), 'TX', 'sales_based_broker', true)$$, '22023', null, 'only for a funding client');
select throws_ok($$select state_deadline_skip((select a from fx), 'NY', 'sales_based_broker', true)$$, '22023', null, 'only for a deadline that exists');
select is(state_deadline_skip((select a from fx), 'TX', 'sales_based_broker', true), true, 'an owner says Texas does not apply to A');
select is(state_deadline_skip((select a from fx), 'TX', 'sales_based_broker', true), false, 'saying it again changes nothing');
select is(pg_temp.due((select a from fx), '2026-10-14'), '{}'::text[], 'the line is hidden');
select is((select state || ' ' || skipped_by from state_deadlines_skipped((select a from fx))), 'TX 11111111-1111-1111-1111-111111111111',
  'the skip is listed with who');
select is((select status from registrations where client_id = (select a from fx) and state = 'TX'), 'lapsed', 'no registration is written');
reset role;
select is(private.state_deadline_alerts('2026-11-01', (select a from fx)), 0, 'a skipped deadline gets no alert');
select is((select count(*) from tasks where client_id = (select a from fx) and engine_key like 'deadline:%'), 0::bigint, 'and no task');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select count(*) from state_deadlines_skipped((select a from fx))), 1::bigint, 'staff of the client read the skip');
reset role;
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select is((select count(*) from state_deadlines_skipped(null)), 0::bigint, 'another agency does not');
reset role;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is(state_deadline_skip((select a from fx), 'TX', 'sales_based_broker', false), true, 'Undo');
select is(pg_temp.due((select a from fx), '2026-10-14'), array['TX 2026-12-31'], 'the line is back');
reset role;
select is(private.state_deadline_alerts('2026-11-01', (select a from fx)), 2, 'and so are its alerts');

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select state_deadline_skip((select a from fx), 'VA', 'sales_based_broker', true)$$, '22023',
  'a renewal of a registration the client holds always applies', 'a renewal of a held registration cannot be marked as not applying (C31)');
reset role;
insert into private.state_deadline_skips (client_id, state, kind) select p, 'TX', 'sales_based_broker' from fx;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select count(*) from state_deadlines_skipped(null) where client_id = (select p from fx)), 0::bigint,
  'a skip of a client not on the funding pack is not listed (C30)');
reset role;
select is((select array_agg(action || ' ' || object_type || ' ' || object_id || ' ' || actor_user_id order by id) from audit_log
           where client_id = (select a from fx) and action like 'deadline.%'),
  array['deadline.skipped state_deadline TX:sales_based_broker 11111111-1111-1111-1111-111111111111',
        'deadline.unskipped state_deadline TX:sales_based_broker 11111111-1111-1111-1111-111111111111'],
  'one audit row per skip and undo, with who; the repeat that changed nothing writes none (C25)');

-- a skip closes the deadline's open task (C29): B has the Texas task the alerts made. Fix round 1, I-1: nothing else is touched, not A's
-- open Texas task (made by the alerts above), nor B's tasks of another state or kind, one already closed or one that is no deadline's.
insert into tasks (client_id, title, engine_key, done_at)
select (select b from fx), v.t, v.k, v.done from (values
  ('b-va', 'deadline:VA:sales_based_broker:2027-09-15', null::timestamptz),
  ('b-tx-broker', 'deadline:TX:commercial_broker:2026-12-31', null),
  ('b-tx-closed', 'deadline:TX:sales_based_broker:2025-12-31', '2026-01-02 12:00:00+00'),
  ('b-plain', null, null)) v (t, k, done);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is(state_deadline_skip((select b from fx), 'TX', 'sales_based_broker', true), true, 'an owner says Texas does not apply to B');
reset role;
select is((select done_at = now() from tasks where client_id = (select b from fx) and engine_key = 'deadline:TX:sales_based_broker:2026-12-31'), true,
  'its open task is closed in the same transaction (C29)');
select is((select done_at is null from tasks where client_id = (select a from fx) and engine_key = 'deadline:TX:sales_based_broker:2026-12-31'), true,
  'another client''s Texas task stays open');
select is((select array_agg(title || ':' || coalesce(to_char(done_at at time zone 'UTC', 'YYYY-MM-DD'), 'open') order by title) from tasks
           where client_id = (select b from fx) and title like 'b-%'),
  array['b-plain:open', 'b-tx-broker:open', 'b-tx-closed:2026-01-02', 'b-va:open'],
  'B''s tasks of another state or kind, one already closed and one that is no deadline''s are left as they are');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is(state_deadline_skip((select b from fx), 'TX', 'sales_based_broker', false), true, 'Undo');
reset role;
select is((select done_at is not null from tasks where client_id = (select b from fx) and engine_key = 'deadline:TX:sales_based_broker:2026-12-31'), true,
  'and undo does not reopen it');

-- ---------------------------------------------------------------- mark as done (C25)

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select state_deadline_done((select a from fx), 'TX', 'sales_based_broker')$$, 'CR007', null, 'staff cannot mark a deadline done');
reset role;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select throws_ok($$select state_deadline_done((select b from fx), 'CA', 'annual_report')$$, '42501', null, 'nor an owner without MFA');
reset role;
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select state_deadline_done((select b from fx), 'CA', 'annual_report')$$, '42501', 'client not found', 'another agency''s client');
select throws_ok($$select state_deadline_done(-1, 'CA', 'annual_report')$$, '42501', 'client not found', 'and an unknown id get the same answer');
reset role;
-- California's line for B today (whatever day the file runs), read before it is marked
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
reset role;
create temp table ca_due as select due_on from public.state_deadlines_due((select b from fx)) where state = 'CA';
select is(private.state_deadline_alerts('2027-01-14', (select b from fx)), 2, 'B''s California report, 60 days out: an alert to each owner, and its task');
-- fix round 1, I-1 and M-2: the mark must leave another client's California task, one already closed and a later cycle's alone
insert into tasks (client_id, title, engine_key, done_at)
select v.c, v.t, v.k, v.done from (values
  ((select a from fx), 'a-ca', 'deadline:CA:annual_report:2027-03-15', null::timestamptz),
  ((select b from fx), 'b-ca-closed', 'deadline:CA:annual_report:2026-03-15', '2026-04-01 12:00:00+00'),
  ((select b from fx), 'b-ca-later', 'deadline:CA:annual_report:2099-03-15', null)) v (c, t, k, done);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is(state_deadline_done((select b from fx), 'CA', 'annual_report'), true, 'an owner marks California''s report done for B');
select is(state_deadline_done((select b from fx), 'CA', 'annual_report'), false, 'marking it again changes nothing: it is no longer open');
reset role;
select is((select done_at = now() from tasks where client_id = (select b from fx) and engine_key = 'deadline:CA:annual_report:2027-03-15'), true,
  'marking it done closes its open task in the same transaction, as a skip does');
select is((select done_at is null from tasks where client_id = (select a from fx) and title = 'a-ca'), true, 'another client''s California task stays open');
select is((select array_agg(title || ':' || coalesce(to_char(done_at at time zone 'UTC', 'YYYY-MM-DD'), 'open') order by title) from tasks
           where client_id = (select b from fx) and title like 'b-%'),
  array['b-ca-closed:2026-04-01', 'b-ca-later:open', 'b-plain:open', 'b-tx-broker:open', 'b-tx-closed:2026-01-02', 'b-va:open'],
  'B''s other tasks are left as they are: another state or kind, already closed, a later cycle''s, no deadline''s');
select is((select status || ' ' || (renews_on = (select (due_on + interval '1 year')::date from ca_due)) || ' ' || done_by || ' ' || (done_at = now())
           from registrations where client_id = (select b from fx) and state = 'CA'),
  'active true 11111111-1111-1111-1111-111111111111 true', 'the record is active, renews a year after the date it was due, and says who marked it and when');
select is((select array_agg(action || ' ' || object_id || ' ' || actor_user_id) from audit_log where client_id = (select b from fx) and action = 'deadline.marked_done'),
  array['deadline.marked_done CA:annual_report 11111111-1111-1111-1111-111111111111'], 'one audit row for the mark, with who');
select is((select after from audit_log where client_id = (select b from fx) and action = 'deadline.marked_done'),
  (select jsonb_build_object('due_on', due_on, 'renews_on', (due_on + interval '1 year')::date) from ca_due), 'and the dates');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$update registrations set done_by = '55555555-5555-5555-5555-555555555555' where client_id = (select b from fx)$$, '42501', null,
  'a member cannot write who marked a deadline done');
select throws_ok($$insert into registrations (client_id, state, kind, status, done_at) select b, 'MO', 'commercial_broker', 'active', now() from fx$$,
  '42501', null, 'nor when');
reset role;
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select lives_ok($$update registrations set number = 'R-1' where client_id = (select b from fx) and state = 'CA'$$,
  'another owner edits the record through the registrations form''s columns');
reset role;
select is((select done_by || ' ' || updated_by from registrations where client_id = (select b from fx) and state = 'CA'),
  '11111111-1111-1111-1111-111111111111 55555555-5555-5555-5555-555555555555', 'who marked it done stays; who last wrote it changes');

-- fix round 1, M-4(b): marking a line whose registration already exists updates that record with the new who and when
update registrations set status = 'lapsed', done_at = '2026-01-01 12:00:00+00' where client_id = (select b from fx) and state = 'CA';
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is(state_deadline_done((select b from fx), 'CA', 'annual_report'), true, 'another owner marks the lapsed California record done');
reset role;
select is((select status || ' ' || done_by || ' ' || (done_at = now()) from registrations where client_id = (select b from fx) and state = 'CA'),
  'active 55555555-5555-5555-5555-555555555555 true', 'the existing record is active again, with the new who and when');

-- ---------------------------------------------------------------- Task F1-2j fix round 2 (EN763, EN757): the job's open tasks closed

-- The migration that unschedules the job closes, never deletes, every task the job made that is still open, as state_deadline_done closes
-- a deadline's task (done_at), matched by the job's engine_key: 'deadline:<state>:<kind>:<date>' of a deadline in private.state_deadlines.
-- Other tasks are left as they are: no key, another engine's key, a key of no deadline (TX's commercial broker), one already closed.
insert into tasks (client_id, title, engine_key)
select (select b from fx), v.t, v.k from (values ('b-engine', 'workflow:1:2'), ('b-mo', 'deadline:MO:commercial_broker:2027-06-30')) v (t, k);
create temp table tasks_before as select count(*) as n from tasks;
select ok(private.state_deadline_tasks_close() > 0, 'closing the deadline job''s open tasks closes them');
select is((select array_agg(title || ':' || case when done_at is null then 'open' when done_at = now() then 'closed now'
                                                  else to_char(done_at at time zone 'UTC', 'YYYY-MM-DD') end order by title)
           from tasks where client_id = (select b from fx) and title like 'b-%'),
  array['b-ca-closed:2026-04-01', 'b-ca-later:closed now', 'b-engine:open', 'b-mo:closed now', 'b-plain:open', 'b-tx-broker:open',
        'b-tx-closed:2026-01-02', 'b-va:closed now'],
  '... each of B''s deadline tasks still open is closed; a task with no key, another engine''s, a key of no deadline or one already closed stays as it was');
select is((select count(*)::int from tasks t where t.done_at is null
             and exists (select 1 from private.state_deadlines s where starts_with(t.engine_key, 'deadline:' || s.state || ':' || s.kind || ':'))),
  0, '... no task the job made is open on any client');
select is((select count(*) from tasks), (select n from tasks_before), '... and no task is deleted');
select is((select p.prosecdef::text || ':' || coalesce(array_to_string(p.proconfig, ','), '') || ':'
                  || (select coalesce(bool_or(has_function_privilege(r, p.oid, 'execute')), false) from unnest(array['anon', 'authenticated', 'service_role']) r)
           from pg_proc p where p.oid = 'private.state_deadline_tasks_close()'::regprocedure),
  'false:search_path="":false', 'the close is a private helper with search_path '''' that no API role can run');

select * from finish();
rollback;
