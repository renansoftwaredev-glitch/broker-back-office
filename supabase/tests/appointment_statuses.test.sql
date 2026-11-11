begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(119);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration runs,
-- manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back. The
-- delete sits in a guard block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R5d-4 (D23): custom appointment statuses. Fixtures (superuser; rolled back):
-- M = owner of agency 1   S = staff of agency 1, assigned to A, the calendar's person   O = owner of agency 2
-- Client A (agency 1, America/Chicago) and C (agency 2). On A: contact ka; S's schedule (Monday to Friday 9 to 5); calendar visit (personal,
-- S, 60 minutes every 60, notice 0). Appointments on mon (the Monday 7 to 13 days ahead), all S's on visit: a1 10:00, a2 11:00, a3 13:00 (a
-- paid deposit), a4 14:00 (a series' visit not announced yet), a5 15:00 (a deposit waiting to be paid, held), a6 16:00 (the team's alert).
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
insert into clients (agency_id, name, timezone)
  select a.id, v.c, 'America/Chicago' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
set local engine.bulk = on;
insert into contacts (client_id, first_name, last_name, phone) select id, 'Kim', 'Avery', '+13125550101' from clients;
set local engine.bulk = off;
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select id, '44444444-4444-4444-4444-444444444444', 'S', 'America/Chicago' from clients where name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '09:00'::time, '17:00'::time from availability_schedules s, generate_series(1, 5) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
  select id, 'Visit', 'visit', 'personal', '44444444-4444-4444-4444-444444444444', 60, 60, 0, 365 from clients where name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k, availability_schedules s;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ka,
       (select id from calendars where slug = 'visit') as visit,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon,
       null::bigint as way, null::bigint as arrived, null::bigint as quote, null::bigint as tentative, null::bigint as missed,
       null::bigint as other;
grant select, update on fx to authenticated, service_role;
create function pg_temp.at(p_hour int) returns timestamptz language sql as $$
  select ((select mon from fx) + make_time(p_hour, 0, 0)) at time zone 'America/Chicago'
$$;
insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
  select (select a from fx), (select ka from fx), 'Visit ' || h, pg_temp.at(h), pg_temp.at(h + 1), (select visit from fx),
         '44444444-4444-4444-4444-444444444444'
  from unnest(array[10, 11, 13, 14, 15, 16]) h;
create temp table ap as select (select id from appointments where title = 'Visit 10') as a1, (select id from appointments where title = 'Visit 11') as a2,
       (select id from appointments where title = 'Visit 13') as a3, (select id from appointments where title = 'Visit 14') as a4,
       (select id from appointments where title = 'Visit 15') as a5, (select id from appointments where title = 'Visit 16') as a6;
grant select on ap to authenticated, service_role;
insert into booking_payments (client_id, appointment_id, price_cents, deposit_cents, state) select (select a from fx), a3, 10000, 2500, 'paid' from ap;
insert into booking_payments (client_id, appointment_id, price_cents, deposit_cents, state, held) select (select a from fx), a5, 10000, 2500, 'pending', true from ap;
insert into private.series_holds (appointment_id, client_id, series_id) select a4, (select a from fx), 0 from ap;
delete from private.automation_events;
delete from activities;

create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"%s","role":"authenticated"}', p_user, p_user, p_aal), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_m() returns void language sql as $$ select pg_temp.as_user('11111111-1111-1111-1111-111111111111') $$;
create function pg_temp.as_s() returns void language sql as $$ select pg_temp.as_user('44444444-4444-4444-4444-444444444444') $$;
create function pg_temp.as_o() returns void language sql as $$ select pg_temp.as_user('33333333-3333-3333-3333-333333333333') $$;
create function pg_temp.events(p_kind text, p_id bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = p_kind and e.subject_type = 'appointment' and e.subject_id = p_id
$$;
create function pg_temp.lines(p_id bigint) returns text[] language sql as $$
  select coalesce(array_agg(x.body ->> 'text' order by x.id), '{}') from activities x
  where x.contact_id = (select contact_id from appointments where id = p_id) and x.body ->> 'text' like format('Appointment "%s"%%', (select title from appointments where id = p_id))
$$;
create function pg_temp.shown(p_id bigint) returns text language sql as $$
  select a.status || coalesce('/' || s.key, '') from appointments a left join appointment_statuses s on s.id = a.custom_status_id where a.id = p_id
$$;

-- ---------------------------------------------------------------- 1. a client's own statuses (owners and admins)

select pg_temp.as_m();
update fx set way = appointment_status_save((select a from fx), null, 'On the way', 'amber', 'confirmed', 0);
update fx set arrived = appointment_status_save((select a from fx), null, 'Arrived', 'teal', 'confirmed', 1);
update fx set quote = appointment_status_save((select a from fx), null, 'Pending quote', 'violet', 'completed', 2);
update fx set tentative = appointment_status_save((select a from fx), null, 'Tentative', 'slate', 'booked', 3);
update fx set missed = appointment_status_save((select a from fx), null, 'No show', 'rose', 'no_show', 4);
reset role;
select is((select array_agg(format('%s %s %s %s %s', key, status, name, color, sort) order by sort) from appointment_statuses where custom),
          array['on_the_way confirmed On the way amber 0', 'arrived confirmed Arrived teal 1', 'pending_quote completed Pending quote violet 2',
                'tentative booked Tentative slate 3', 'no_show_2 no_show No show rose 4'],
          'an owner adds statuses under the system ones, each keyed by its name (a system status''s key gets a number)');
select pg_temp.as_m();
select throws_ok($$select appointment_status_save((select a from fx), null, 'CONFIRMED', 'blue', 'booked', 0)$$, 'BK039', null,
                 'a system status''s name is taken, in any case');
select throws_ok($$select appointment_status_save((select a from fx), null, 'on the WAY', 'blue', 'booked', 0)$$, 'BK039', null,
                 'so is another status''s');
select throws_ok($$select appointment_status_save((select a from fx), null, 'Pending payment', 'blue', 'booked', 0)$$, 'BK039', null,
                 'and a paid booking''s hold');
select throws_ok($$select appointment_status_save((select a from fx), null, 'Called off', 'blue', 'cancelled', 0)$$, '22023', null,
                 'nothing sits under cancelled [A]: a cancel stays the one Cancel');
select throws_ok($$select appointment_status_save((select a from fx), null, 'Odd', 'blue', 'pending', 0)$$, '22023', null, 'nor under anything else');
select throws_ok($$select appointment_status_save((select a from fx), (select arrived from fx), 'Arrived', 'teal', 'completed', 1)$$, '22023', null,
                 'the status one sits under stays as it was made');
select throws_ok($$select appointment_status_save((select a from fx), null, 'Odd', 'pink', 'booked', 0)$$, '23514', null, 'a colour of the swatches only');
select lives_ok($$select appointment_status_save((select a from fx), (select arrived from fx), 'On site', 'green', 'confirmed', 1)$$, 'renamed');
update fx set other = appointment_status_save((select a from fx), null, '2nd visit!', 'blue', 'booked', 5);
reset role;
select is((select format('%s %s %s', key, name, color) from appointment_statuses where id = (select arrived from fx)), 'arrived On site green',
          'a rename keeps its key (what a workflow names)');
select is((select key from appointment_statuses where id = (select other from fx)), 's_2nd_visit', 'a key starts with a letter');
select pg_temp.as_s();
select throws_ok($$select appointment_status_save((select a from fx), null, 'Mine', 'blue', 'booked', 0)$$, 'CR007', null, 'staff do not add statuses');
select throws_ok($$select appointment_status_remove((select other from fx))$$, 'CR007', null, 'nor remove them');
select throws_ok($$select appointment_status_restore((select other from fx))$$, 'CR007', null, 'nor restore them');
select pg_temp.as_o();
select throws_ok($$select appointment_status_save((select a from fx), null, 'Theirs', 'blue', 'booked', 0)$$, '42501', null, 'another agency''s owner reaches nothing');
select throws_ok($$select appointment_status_save((select c from fx), (select way from fx), 'Theirs', 'blue', 'confirmed', 0)$$, 'BK037', null,
                 'nor through their own client');
select throws_ok($$select appointment_status_remove((select way from fx))$$, 'BK037', null, 'and cannot remove A''s');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select appointment_status_save((select a from fx), null, 'Later', 'blue', 'booked', 0)$$, '42501', null, 'without MFA, nothing');
reset role;
-- 20 not archived at most [A]
insert into appointment_statuses (client_id, status, custom, key, name, color) select (select a from fx), 'booked', true, 'x' || n, 'X ' || n, 'blue'
  from generate_series(1, 14) n;
select pg_temp.as_m();
select throws_ok($$select appointment_status_save((select a from fx), null, 'One more', 'blue', 'booked', 0)$$, 'BK038', null, 'a 21st is refused');
reset role;
update appointment_statuses set archived_at = now() where key = 'x14';
select pg_temp.as_m();
select lives_ok($$select appointment_status_save((select a from fx), null, 'One more', 'blue', 'booked', 0)$$, 'an archived one does not count');
select throws_ok($$select appointment_status_restore((select id from appointment_statuses where key = 'x14'))$$, 'BK038', null,
                 'nor comes back past 20');
reset role;
delete from appointment_statuses where key ~ '^x\d' or key = 'one_more';

-- ---------------------------------------------------------------- 2. renaming a system status (how it reads; the stored value stays)

select pg_temp.as_m();
select lives_ok($$select appointment_status_rename((select a from fx), 'completed', 'Job done')$$, 'Completed reads as Job done');
select throws_ok($$select appointment_status_rename((select a from fx), 'confirmed', 'job DONE')$$, 'BK039', null, 'a name another status has now');
select throws_ok($$select appointment_status_save((select a from fx), null, 'Job done', 'blue', 'booked', 0)$$, 'BK039', null, 'for a custom one too');
select throws_ok($$select appointment_status_rename((select a from fx), 'confirmed', 'On site')$$, 'BK039', null, 'or a custom status has');
select lives_ok($$select appointment_status_rename((select a from fx), 'no_show', 'Missed')$$, 'No-show reads as Missed');
select lives_ok($$select appointment_status_rename((select a from fx), 'booked', 'Booked')$$, 'its own name puts it back');
select throws_ok($$select appointment_status_rename((select a from fx), 'pending', 'Odd')$$, '22023', null, 'only a system status is renamed');
select lives_ok($$select appointment_status_rename((select a from fx), 'completed', 'Job Done')$$, 'a renamed status takes a new spelling of its own name');
select lives_ok($$select appointment_status_rename((select a from fx), 'confirmed', 'CONFIRMED')$$, 'and its usual name in capitals is a rename of its own');
select lives_ok($$select appointment_status_save((select a from fx), (select way from fx), 'On the way', 'amber', 'confirmed', 0)$$,
                'a custom status saved with its own name (a colour or a place changed)');
select is((select array[(select name from appointment_statuses where key = 'completed'), (select name from appointment_statuses where key = 'confirmed')]),
          array['Job Done', 'CONFIRMED'], 'the new names are kept');
select lives_ok($$select appointment_status_rename((select a from fx), 'completed', 'Job done')$$, 'back to Job done');
select lives_ok($$select appointment_status_rename((select a from fx), 'confirmed', '')$$, 'empty puts Confirmed back');
reset role;
select is((select array_agg(format('%s %s %s', key, status, name) order by key) from appointment_statuses where not custom),
          array['completed completed Job done', 'no_show no_show Missed'], 'one row per renamed status, keyed by it, no colour');
select pg_temp.as_s();
select throws_ok($$select appointment_status_rename((select a from fx), 'completed', 'Done')$$, 'CR007', null, 'staff do not rename');
select is((select count(*) from appointment_statuses), 8::bigint, 'staff read the client''s statuses');
reset role;

-- ---------------------------------------------------------------- 3. setting a status (a member who may change the appointment)

select pg_temp.as_s();
select lives_ok($$select appointment_status_set((select a1 from ap), 'confirmed', (select way from fx))$$, 'S sets On the way on a booked visit');
reset role;
select is(pg_temp.shown((select a1 from ap)), 'confirmed/on_the_way', 'it is confirmed, and shows On the way');
select is(array[pg_temp.events('appointment.confirmed', (select a1 from ap)), pg_temp.events('appointment.status_changed', (select a1 from ap))],
          array[1, 1]::bigint[], 'one appointment.confirmed (every confirm rule) and one appointment.status_changed');
select is((select e.payload -> 'match' from private.automation_events e where e.kind = 'appointment.status_changed' and e.subject_id = (select a1 from ap)),
          '{"status_key": "on_the_way"}'::jsonb, 'the event names the status by its key (the trigger matches it)');
select is(pg_temp.lines((select a1 from ap)), array['Appointment "Visit 10" marked On the way'], 'one timeline line, in the status''s name');
select pg_temp.as_s();
-- fix round 1 (m1): on On the way, a call that names it with another system status is refused, not taken as a plain Completed
select throws_ok($$select appointment_status_set((select a1 from ap), 'completed', (select way from fx))$$, '22023', null,
                 'its custom status named with another system status is refused while it has that custom status');
reset role;
select is(pg_temp.shown((select a1 from ap)), 'confirmed/on_the_way', 'and nothing changed');
select pg_temp.as_s();
select lives_ok($$select appointment_status_set((select a1 from ap), 'confirmed', (select way from fx))$$, 'set again');
select lives_ok($$select appointment_status_set((select a1 from ap), 'confirmed', (select arrived from fx))$$, 'then On site (under confirmed too)');
reset role;
select is(array[pg_temp.events('appointment.confirmed', (select a1 from ap)), pg_temp.events('appointment.status_changed', (select a1 from ap))],
          array[1, 2]::bigint[], 'the same again starts nothing; another custom status starts its own event, no second confirm');
select pg_temp.as_s();
select lives_ok($$select appointment_status_set((select a1 from ap), 'confirmed')$$, 'plain Confirmed');
reset role;
select is(pg_temp.shown((select a1 from ap)), 'confirmed', 'clears the custom status');
select is(array[pg_temp.events('appointment.confirmed', (select a1 from ap)), pg_temp.events('appointment.status_changed', (select a1 from ap))],
          array[1, 2]::bigint[], 'and starts nothing (its system status did not change)');
-- fix round 1 (m5): the timeline says so, so its last line never still reads the custom status
select is((pg_temp.lines((select a1 from ap)))[3], 'Appointment "Visit 10" marked confirmed', 'back to plain Confirmed: one line in the system status''s words');
select pg_temp.as_s();
select throws_ok($$select appointment_status_set((select a1 from ap), 'completed', (select way from fx))$$, '22023', null,
                 'a custom status comes with its own system status only');
select throws_ok($$select appointment_status_set((select a1 from ap), null, (select way from fx))$$, '22023', null, 'which is named');
select throws_ok($$select appointment_status_set((select a1 from ap), 'confirmed', (select id from appointment_statuses where key = 'completed'))$$, 'BK037', null,
                 'a rename is not a status to set');
select throws_ok($$select appointment_status_set((select a1 from ap), 'cancelled')$$, '22023', null, 'cancelling stays appointment_cancel''s (its reason and refunds)');
select lives_ok($$select appointment_status_set((select a1 from ap), 'no_show')$$, 'a no-show');
reset role;
select is((pg_temp.lines((select a1 from ap)))[4], 'Appointment "Visit 10" marked Missed', 'the timeline uses the client''s name for a system status');
-- fix round 1 (m4): the team's alert of a no-show says it as the client does (S is a6's person; M marks it)
select pg_temp.as_m();
select appointment_status_set((select a6 from ap), 'no_show');
select appointment_status_set((select a6 from ap), 'booked');
select appointment_status_set((select a6 from ap), 'no_show', (select missed from fx));
reset role;
select is((select array_agg(split_part(n.text, ': ', 1) || ': ' || split_part(n.text, ': ', 2) order by n.id) from notifications n
           where n.user_id = '44444444-4444-4444-4444-444444444444' and n.text like 'Marked %'),
          array['Marked Missed: Visit 16, Kim Avery, ' || to_char(pg_temp.at(16) at time zone 'America/Chicago', 'Dy Mon FMDD, FMHH12:MI AM'),
                'Marked No show: Visit 16, Kim Avery, ' || to_char(pg_temp.at(16) at time zone 'America/Chicago', 'Dy Mon FMDD, FMHH12:MI AM')],
          'the alert names a no-show as the client does: its name for No-show, or the custom status it was marked with');
update fx set other = (select id from appointment_statuses where custom and status = 'booked' and key = 'tentative');
select pg_temp.as_o();
select throws_ok($$select appointment_status_set((select a1 from ap), 'booked', (select other from fx))$$, 'BK006', null, 'another agency reaches no appointment');
reset role;
insert into appointment_statuses (client_id, status, custom, key, name, color) select (select c from fx), 'confirmed', true, 'theirs', 'Theirs', 'blue';
update fx set other = (select id from appointment_statuses where key = 'theirs'); -- read here: M cannot read it
select pg_temp.as_m();
select throws_ok($$select appointment_status_set((select a1 from ap), 'confirmed', (select other from fx))$$, 'BK037', null,
                 'nor is another client''s status set here');
select lives_ok($$select appointment_status_save((select a from fx), null, 'Theirs', 'blue', 'booked', 9)$$, 'another client''s names take nothing from this one');
select throws_ok($$select appointment_status_remove((select id from appointment_statuses where key = 'completed'))$$, 'BK037', null,
                 'a rename is not removed as a status (its name is emptied instead)');
reset role;
delete from appointment_statuses where client_id = (select a from fx) and key = 'theirs';
select pg_temp.as_m();

-- ---------------------------------------------------------------- 4. the stored status moves on by another path

select lives_ok($$select appointment_status_set((select a1 from ap), 'confirmed', (select way from fx))$$, 'On the way again');
select lives_ok($$select appointment_cancel((select a1 from ap), 'Rain')$$, 'then cancelled');
reset role;
select is(pg_temp.shown((select a1 from ap)), 'cancelled', 'a cancel clears the custom status');
select is((select count(*) from unnest(pg_temp.lines((select a1 from ap))) l where l = 'Appointment "Visit 10" marked cancelled'), 1::bigint,
          'with one line, the cancel''s (fix round 1, m5: the cleared custom status adds none of its own)');
update appointments set status = 'confirmed', custom_status_id = (select way from fx) where id = (select a1 from ap);
update appointments set status = 'completed' where id = (select a1 from ap);
select is(pg_temp.shown((select a1 from ap)), 'completed', 'so does any status set by another path (a reply, a payment, a sync, the tick)');
select throws_ok($$update appointments set custom_status_id = (select way from fx) where id = (select a1 from ap)$$, '22023', null,
                 'a custom status is never set under another one');
select throws_ok($$update appointments set custom_status_id = (select id from appointment_statuses where key = 'completed') where id = (select a1 from ap)$$,
                 '22023', null, 'nor a rename');
select throws_ok($$update appointments set custom_status_id = (select id from appointment_statuses where key = 'theirs') where id = (select a1 from ap)$$,
                 '22023', null, 'nor another client''s');

-- ---------------------------------------------------------------- 5. a custom status is its system status, never more

-- slots
create temp table slots as select array(select starts_at from calendar_slots((select visit from fx), pg_temp.at(0), pg_temp.at(23), 'America/Chicago')) as plain;
select pg_temp.as_s();
select appointment_status_set((select a2 from ap), 'booked', (select tentative from fx));
reset role;
select is(array(select starts_at from calendar_slots((select visit from fx), pg_temp.at(0), pg_temp.at(23), 'America/Chicago')), (select plain from slots),
          'a custom status under booked takes the same time a booked one does');
select pg_temp.as_s();
select appointment_status_set((select a2 from ap), 'no_show');
reset role;
update slots set plain = array(select starts_at from calendar_slots((select visit from fx), pg_temp.at(0), pg_temp.at(23), 'America/Chicago'));
select pg_temp.as_s();
select appointment_status_set((select a2 from ap), 'no_show', (select missed from fx));
reset role;
select is(array(select starts_at from calendar_slots((select visit from fx), pg_temp.at(0), pg_temp.at(23), 'America/Chicago')), (select plain from slots),
          'and one under no-show what a no-show does');
-- reminders: a custom-only change starts none of the events a reminders workflow waits on or stops at
select is((select count(*) from private.automation_events e where e.subject_id = (select a2 from ap) and e.kind <> 'appointment.status_changed'
                                                              and e.kind <> 'appointment.no_show'), 0::bigint,
          'no booked, changed, confirmed or cancelled event from a custom status');
select is(pg_temp.events('appointment.no_show', (select a2 from ap)), 1::bigint, 'the no-show counted once (the system status''s own event)');
update appointments set starts_at = starts_at + interval '30 minutes', ends_at = ends_at + interval '30 minutes' where id = (select a2 from ap);
select is(array[pg_temp.events('appointment.status_changed', (select a2 from ap)), pg_temp.events('appointment.changed', (select a2 from ap))], array[2, 1]::bigint[],
          'a move keeps the status and starts no status event (only its own appointment.changed)');
select is(pg_temp.shown((select a2 from ap)), 'no_show/no_show_2', 'and the custom status stays');
-- a custom status changed alone (the service role's own write): its event all the same, once
update appointments set custom_status_id = null where id = (select a2 from ap);
update appointments set custom_status_id = (select missed from fx) where id = (select a2 from ap);
select is(pg_temp.events('appointment.status_changed', (select a2 from ap)), 3::bigint, 'a custom status set alone starts its event once');
-- deposits: the balance invoice follows completed, once
select pg_temp.as_s();
select appointment_status_set((select a3 from ap), 'completed', (select quote from fx));
reset role;
select is((select count(*) from invoices i join booking_payments b on b.balance_invoice_id = i.id where b.appointment_id = (select a3 from ap)), 1::bigint,
          'Pending quote (under completed) invoices the balance, as Completed does');
select pg_temp.as_m();
select lives_ok($$select appointment_status_set((select a3 from ap), 'completed')$$, 'then plain Completed');
reset role;
select is((select count(*) from invoices where client_id = (select a from fx) and kind = 'invoice'), 1::bigint, 'still one balance invoice');
-- a held booking (a deposit waiting to be paid): a custom status under booked keeps the hold and starts nothing
select pg_temp.as_m();
select appointment_status_set((select a5 from ap), 'booked', (select tentative from fx));
reset role;
select is((select held from booking_payments where appointment_id = (select a5 from ap)), true, 'Pending payment stays held under Tentative');
select is((select count(*) from private.automation_events e where e.subject_id = (select a5 from ap)), 0::bigint, 'and nothing starts while it is held');
-- a series' visit not announced yet: under booked it stays held; under confirmed it is announced, as a confirm does
select pg_temp.as_m();
select appointment_status_set((select a4 from ap), 'booked', (select tentative from fx));
reset role;
select is((select count(*) from private.series_holds h where h.appointment_id = (select a4 from ap)), 1::bigint, 'a series'' held visit stays held under Tentative');
select is((select count(*) from private.automation_events e where e.subject_id = (select a4 from ap)), 0::bigint, 'with no event');
select pg_temp.as_m();
select appointment_status_set((select a4 from ap), 'confirmed', (select way from fx));
reset role;
select is((select count(*) from private.series_holds h where h.appointment_id = (select a4 from ap)), 0::bigint, 'On the way releases it, as Confirmed does');
select is(array[pg_temp.events('appointment.booked', (select a4 from ap)), pg_temp.events('appointment.status_changed', (select a4 from ap))],
          array[1, 1]::bigint[], 'its booked event once (its confirmation and reminders) and the status''s event once');

-- ---------------------------------------------------------------- 6. archive, not delete, while appointments show it

select pg_temp.as_m();
update fx set other = appointment_status_save((select a from fx), null, 'Unused', 'blue', 'booked', 9);
select is(appointment_status_remove((select other from fx)), 'deleted', 'a status no appointment shows is deleted');
select is(appointment_status_remove((select tentative from fx)), 'archived', 'one an appointment shows is archived');
select is(appointment_status_remove((select tentative from fx)), 'archived', 'again: still archived');
reset role;
select is((select count(*) from appointment_statuses where id = (select other from fx)), 0::bigint, 'the unused one is gone');
select is(pg_temp.shown((select a5 from ap)), 'booked/tentative', 'the archived one stays on its appointments');
select pg_temp.as_m();
select throws_ok($$select appointment_status_set((select a2 from ap), 'booked', (select tentative from fx))$$, 'BK037', null, 'and is set on no other');
select lives_ok($$select appointment_status_save((select a from fx), null, 'Tentative', 'blue', 'booked', 9)$$, 'its name is free for a new one');
select throws_ok($$select appointment_status_restore((select tentative from fx))$$, 'BK039', null, 'so it comes back only under a free name');
reset role;
delete from appointment_statuses where key = 'tentative_2';
select pg_temp.as_m();
select lives_ok($$select appointment_status_restore((select tentative from fx))$$, 'restored');
select lives_ok($$select appointment_status_set((select a2 from ap), 'booked', (select tentative from fx))$$, 'and set again');
reset role;
select is((select archived_at from appointment_statuses where id = (select tentative from fx)), null, 'offered again');
select throws_ok($$delete from appointment_statuses where id = (select tentative from fx)$$, '23503', null, 'a status in use is never deleted, even by the service role');

-- ---------------------------------------------------------------- 7. who reads and writes what

select pg_temp.as_o();
select is((select count(*) from appointment_statuses), 1::bigint, 'another agency''s owner reads their own client''s statuses only');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444', 'aal1');
select is((select count(*) from appointment_statuses), 0::bigint, 'without MFA, none');
select pg_temp.as_m();
select throws_ok($$insert into appointment_statuses (client_id, status, custom, key, name, color) values ((select a from fx), 'booked', true, 'k', 'K', 'blue')$$,
                 '42501', null, 'members never write statuses directly');
select throws_ok($$update appointment_statuses set name = 'X' where id = (select way from fx)$$, '42501', null, 'nor change them');
select throws_ok($$update appointments set custom_status_id = null where id = (select a2 from ap)$$, '42501', null, 'nor an appointment''s');
reset role;
select ok(not has_table_privilege('anon', 'public.appointment_statuses', 'select') and not has_table_privilege('anon', 'public.appointment_lists', 'select'),
          'anon reads neither');
-- saved lists: each person's own
select pg_temp.as_s();
select lives_ok($$insert into appointment_lists (client_id, name, status, calendars, people, days)
                  values ((select a from fx), 'My no-shows', 'no_show', array[(select visit from fx)::text], array['44444444-4444-4444-4444-444444444444'::uuid], 7)$$,
                'S saves a list');
select throws_ok($$insert into appointment_lists (client_id, user_id, name) values ((select a from fx), '11111111-1111-1111-1111-111111111111', 'Theirs')$$,
                 '42501', null, 'never in someone else''s name');
select throws_ok($$insert into appointment_lists (client_id, name) values ((select c from fx), 'Elsewhere')$$, '42501', null, 'nor in a client they do not reach');
select throws_ok($$insert into appointment_lists (client_id, name, calendars) values ((select a from fx), 'Odd', array['1;drop'])$$, '23514', null,
                 'calendars are ids or none');
select throws_ok($$insert into appointment_lists (client_id, name, status) values ((select a from fx), 'Odd', 'No Show')$$, '23514', null,
                 'a status is a key');
select is((select count(*) from appointment_lists), 1::bigint, 'S reads their list');
select pg_temp.as_m();
select is((select count(*) from appointment_lists), 0::bigint, 'M does not read S''s');
delete from appointment_lists;
reset role;
select is((select count(*) from appointment_lists), 1::bigint, 'nor delete it');
select pg_temp.as_s();
delete from appointment_lists;
reset role;
select is((select count(*) from appointment_lists), 0::bigint, 'S deletes their own');
-- functions
select ok(has_function_privilege('authenticated', 'public.appointment_status_save(bigint, bigint, text, text, text, int)', 'execute')
          and has_function_privilege('authenticated', 'public.appointment_status_rename(bigint, text, text)', 'execute')
          and has_function_privilege('authenticated', 'public.appointment_status_remove(bigint)', 'execute')
          and has_function_privilege('authenticated', 'public.appointment_status_restore(bigint)', 'execute')
          and has_function_privilege('authenticated', 'public.appointment_status_set(bigint, text, bigint)', 'execute'),
          'members run the five (each checks who they are)');
select ok(not has_function_privilege('anon', 'public.appointment_status_save(bigint, bigint, text, text, text, int)', 'execute')
          and not has_function_privilege('anon', 'public.appointment_status_set(bigint, text, bigint)', 'execute')
          and not has_function_privilege('service_role', 'public.appointment_status_set(bigint, text, bigint)', 'execute')
          and not has_function_privilege('service_role', 'public.appointment_status_save(bigint, bigint, text, text, text, int)', 'execute'),
          'anon and the service role none');
select ok(not has_function_privilege('authenticated', 'private.appointment_status_fit()', 'execute')
          and not has_function_privilege('authenticated', 'private.appointment_status_taken(bigint, text, bigint, text)', 'execute')
          and not has_function_privilege('authenticated', 'private.engine_appointment_events()', 'execute')
          and not has_function_privilege('authenticated', 'private.appointment_alerts()', 'execute')
          and not has_function_privilege('service_role', 'private.appointment_alerts()', 'execute'),
          'the private ones run only inside the definers and the triggers');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
           and p.proname in ('appointment_status_save', 'appointment_status_rename', 'appointment_status_remove', 'appointment_status_restore',
                             'appointment_status_set', 'appointment_status_fit', 'appointment_status_taken', 'engine_appointment_events',
                             'appointment_alerts')
           and not coalesce(p.proconfig @> array['search_path=""'], false)), 0::bigint, 'each with search_path ''''');
select is((select count(*) from pg_proc p where p.proname = 'appointment_status_set'), 1::bigint, 'appointment_status_set has one signature (no overload)');
select ok(not exists (select 1 from pg_policies p where p.tablename = 'appointment_statuses' and p.cmd <> 'SELECT'), 'statuses: its only policy reads');

select * from finish();
rollback;
