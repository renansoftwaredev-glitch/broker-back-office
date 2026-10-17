begin;
create extension if not exists pgtap with schema extensions;
select plan(67);

-- Self-contained (as conversations.test.sql): every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R4a-2: saved replies, Send later and its drain. Fixtures (superuser; rolled back): agency-1's owner (m), staff assigned to client A
-- (s), staff assigned to nothing (s2); agency-2's owner (m2) with client C. A has Ann (texts and email), Bo (texts) and Cy (email only), each
-- with a conversation; C has Dee. A has one texting number, +13125550100.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name) select a.id, v.c from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into messaging_settings (client_id) select id from clients;
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', '+13125550100', 'PN' || repeat('0', 32) from clients where name = 'A';
-- the zones where it is the middle of the night now, and where texts may go now (a weekday afternoon), whatever the clock says
create temp table zones as
select (select name from pg_timezone_names where name ~ '^(America|Europe|Asia|Africa|Australia|Pacific)/[A-Za-z_]+$'
          and (now() at time zone name)::time between '01:00' and '06:00' order by name limit 1) as night,
       (select name from pg_timezone_names where name ~ '^(America|Europe|Asia|Africa|Australia|Pacific)/[A-Za-z_]+$'
          and (now() at time zone name)::time between '13:00' and '18:00' and extract(isodow from (now() at time zone name)) < 7
        order by name limit 1) as open;
insert into contacts (client_id, first_name, phone, email, timezone)
  select c.id, v.f, v.p, v.e, v.z from clients c
  join (values ('A', 'Ann', '+13125550111', 'ann@example.com', 'America/Chicago'),
               ('A', 'Fay', '+13125550115', null, (select open from zones)),
               ('A', 'Bo', '+13125550112', null, (select night from zones)),
               ('A', 'Cy', null, 'cy@example.com', 'America/Chicago'),
               ('A', 'Eli', '+13125550114', null, (select open from zones)),
               ('C', 'Dee', '+13125550113', null, (select open from zones))) v (c, f, p, e, z)
    on v.c = c.name;
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body)
  select k.client_id, k.id, 'sms', 'in', 'received', 'twilio', 'SM' || k.id, 'Hello' from contacts k;
reset role;
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from contacts where first_name = 'Ann') as ann, (select id from contacts where first_name = 'Bo') as bo,
       (select id from contacts where first_name = 'Cy') as cy, (select id from contacts where first_name = 'Dee') as dee,
       (select id from contacts where first_name = 'Eli') as eli, (select id from contacts where first_name = 'Fay') as fay,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '55555555-5555-5555-5555-555555555555'::uuid as s2, '22222222-2222-2222-2222-222222222222'::uuid as m2;
grant select on fx, zones to authenticated, service_role;
select isnt((select night from zones), null, 'a zone in the middle of the night exists now');

create function pg_temp.as_user(p_user uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', p_aal)::text, true);
$$;
-- a time in Chicago, p_days from today, at p_time
create function pg_temp.chicago(p_days int, p_time time) returns timestamptz language sql as $$
  select ((now() at time zone 'America/Chicago')::date + p_days + p_time) at time zone 'America/Chicago';
$$;
grant execute on function pg_temp.as_user(uuid, text), pg_temp.chicago(int, time) to authenticated, service_role;

-- ---------------------------------------------------------------- snippets: members of the client read and write

select pg_temp.as_user((select m from fx));
set local role authenticated;
select lives_ok($$insert into snippets (client_id, name, body) select a, 'On my way', 'Hi {{contact.first_name}}, I am on my way.' from fx$$, 'the owner adds a saved reply');
select is((select created_by from snippets where name = 'On my way'), '11111111-1111-1111-1111-111111111111'::uuid, 'who made it is the caller');
select throws_ok($$insert into snippets (client_id, name, body, created_by) select a, 'Spoof', 'x', s2 from fx$$, '42501', null, 'nobody writes created_by');
reset role;
select pg_temp.as_user((select s from fx));
set local role authenticated;
select lives_ok($$insert into snippets (client_id, folder, name, body, channel) select a, 'Booking', 'Booked', 'You are booked.', 'sms' from fx$$, 'assigned staff add one too');
select lives_ok($$update snippets set body = 'You are booked in.' where name = 'Booked'$$, 'and edit it');
select is((select count(*) from snippets), 2::bigint, 'assigned staff read the client''s saved replies');
reset role;
select pg_temp.as_user((select s2 from fx));
set local role authenticated;
select is((select count(*) from snippets), 0::bigint, 'staff not assigned to the client read none');
select throws_ok($$insert into snippets (client_id, name, body) select a, 'Nope', 'x' from fx$$, '42501', null, 'and add none');
reset role;
select pg_temp.as_user((select s from fx), 'aal1');
set local role authenticated;
select is((select count(*) from snippets), 0::bigint, 'without MFA, none');
reset role;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select is((select count(*) from snippets), 0::bigint, 'another agency reads none');
update snippets set body = 'changed' where true;
delete from snippets where true;
reset role;
select is((select count(*) from snippets where body <> 'changed'), 2::bigint, 'and changes or deletes none');
select pg_temp.as_user((select s from fx));
set local role authenticated;
select lives_ok($$delete from snippets where name = 'Booked'$$, 'staff delete one');
select throws_ok($$insert into snippets (client_id, name, body) select a, 'On my way', 'again' from fx$$, '23505', null, 'a name once per client');
reset role;
select is((select count(*) from snippets), 1::bigint, 'one left');

-- ---------------------------------------------------------------- Send later: schedule, edit, cancel

select pg_temp.as_user((select m from fx));
set local role authenticated;
create temp table added on commit drop as
select public.scheduled_message_add((select ann from fx), 'sms', '+13125550100', '', 'See you {{contact.first_name}}', '{}', '{}', pg_temp.chicago(2, '10:30')) as r;
reset role;
select ok((select r ? 'id' from added), 'the owner schedules a text from the client''s number');
create temp table ids as select (select (r ->> 'id')::bigint from added) as t;
grant select on ids to authenticated, service_role;
select results_eq($$select client_id, contact_id, channel, from_number, status, created_by, conversation_id = (select id from conversations where contact_id = (select ann from fx))
                    from scheduled_messages where id = (select t from ids)$$,
  $$select a, ann, 'sms', '+13125550100', 'scheduled', m, true from fx$$, 'stored as scheduled, by the caller, on the contact''s conversation');

select pg_temp.as_user((select m from fx));
set local role authenticated;
select results_eq($$select public.scheduled_message_add((select cy from fx), 'email', null, 'Re: visit', 'Thanks', '{x@example.com}', '{y@example.com}', pg_temp.chicago(2, '03:00')) ? 'id'$$,
  $$values (true)$$, 'an email has no quiet hours: 3 AM is fine');
select throws_ok($$select public.scheduled_message_add((select ann from fx), 'sms', null, '', 'Late', '{}', '{}', now() - interval '1 minute')$$, 'CV003', null, 'never in the past');
select throws_ok($$select public.scheduled_message_add((select ann from fx), 'sms', null, '', 'Far', '{}', '{}', now() + interval '400 days')$$, 'CV003', null, 'nor more than a year out');
select throws_ok($$select public.scheduled_message_add((select ann from fx), 'sms', '+13125559999', '', 'Hi', '{}', '{}', pg_temp.chicago(2, '10:30'))$$, 'CV005', null,
  'a number that is not the client''s');
select throws_ok($$select public.scheduled_message_add((select cy from fx), 'email', null, '', 'No subject', '{}', '{}', pg_temp.chicago(2, '10:30'))$$, '22023', null, 'an email needs a subject');
select throws_ok($$select public.scheduled_message_add((select cy from fx), 'email', null, 'S', 'Hi', '{not-an-address}', '{}', pg_temp.chicago(2, '10:30'))$$, '22023', null,
  'a copy that is not an address');
select throws_ok($$select public.scheduled_message_add((select ann from fx), 'sms', null, '', 'Hi', '{x@example.com}', '{}', pg_temp.chicago(2, '10:30'))$$, '22023', null, 'a text has no copies');
-- quiet hours: 3 AM in Chicago, Ann's zone
select results_eq($$select (public.scheduled_message_add((select ann from fx), 'sms', null, '', 'Early', '{}', '{}', pg_temp.chicago(3, '03:00')) ->> 'quiet_until')::timestamptz$$,
  $$select (((pg_temp.chicago(3, '00:00') at time zone 'America/Chicago')::date
            + case when extract(isodow from pg_temp.chicago(3, '00:00') at time zone 'America/Chicago') = 7 then time '12:00' else time '09:00' end)
           at time zone 'America/Chicago')$$,
  'a text at 3 AM is not stored: the answer is the next allowed time, 9 AM (noon on a Sunday)');
reset role;
select is((select count(*) from scheduled_messages where body = 'Early'), 0::bigint, 'nothing stored for it');

-- not yours is the same as unknown
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select throws_ok($$select public.scheduled_message_add((select ann from fx), 'sms', null, '', 'Hi', '{}', '{}', pg_temp.chicago(2, '10:30'))$$, 'CV001', null,
  'another agency''s owner cannot schedule to A''s contact: CV001');
select throws_ok($$select public.scheduled_message_add(-1, 'sms', null, '', 'Hi', '{}', '{}', pg_temp.chicago(2, '10:30'))$$, 'CV001', null, 'the same as an unknown contact');
select throws_ok($$select public.scheduled_message_edit((select t from ids), '', 'Mine now', '{}', '{}', pg_temp.chicago(2, '11:00'))$$, 'CV002', null, 'nor edit A''s row: CV002');
select throws_ok($$select public.scheduled_message_edit(-1, '', 'x', '{}', '{}', pg_temp.chicago(2, '11:00'))$$, 'CV002', null, 'the same as an unknown id');
select throws_ok($$select public.scheduled_message_cancel((select t from ids))$$, 'CV002', null, 'nor cancel it: CV002');
select throws_ok($$select public.scheduled_message_cancel(-1)$$, 'CV002', null, 'the same as an unknown id');
select is((select count(*) from scheduled_messages), 0::bigint, 'and reads none of A''s');
reset role;
select pg_temp.as_user((select s2 from fx));
set local role authenticated;
select throws_ok($$select public.scheduled_message_cancel((select t from ids))$$, 'CV002', null, 'unassigned staff: CV002');
select is((select count(*) from scheduled_messages), 0::bigint, 'unassigned staff read none');
reset role;
select pg_temp.as_user((select s from fx));
set local role authenticated;
select is((select count(*) from scheduled_messages), 2::bigint, 'assigned staff read the client''s');
select throws_ok($$insert into scheduled_messages (client_id, conversation_id, contact_id, channel, body, send_at, created_by)
                   select a, 1, ann, 'sms', 'x', now(), s from fx$$, '42501', null, 'members never write the table itself');
select throws_ok($$update scheduled_messages set body = 'x'$$, '42501', null, 'nor update it');
select results_eq($$select public.scheduled_message_edit((select t from ids), '', 'See you soon', '{}', '{}', pg_temp.chicago(2, '11:00')) ->> 'id'$$,
  $$select t::text from ids$$, 'assigned staff edit it');
reset role;
select results_eq($$select body, send_at = pg_temp.chicago(2, '11:00') from scheduled_messages where id = (select t from ids)$$, $$values ('See you soon', true)$$, 'the words and time changed');

update scheduled_messages set send_at = now() + interval '30 seconds' where id = (select t from ids);
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.scheduled_message_edit((select t from ids), '', 'Too late', '{}', '{}', pg_temp.chicago(2, '11:00'))$$, 'CV004', null,
  'no edit within a minute of sending');
reset role;
update scheduled_messages set status = 'sent', send_at = now() - interval '1 minute' where id = (select t from ids);
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.scheduled_message_edit((select t from ids), '', 'After', '{}', '{}', pg_temp.chicago(2, '11:00'))$$, 'CV004', null, 'no edit after sending');
select throws_ok($$select public.scheduled_message_cancel((select t from ids))$$, 'CV004', null, 'no cancel after sending');
select lives_ok($$select public.scheduled_message_cancel((select id from scheduled_messages where channel = 'email'))$$, 'cancel one still scheduled');
reset role;
select results_eq($$select status, error_code from scheduled_messages where channel = 'email'$$, $$values ('cancelled', null::text)$$, 'it is cancelled, with no reason (the person''s own)');

-- ---------------------------------------------------------------- the drain

delete from scheduled_messages;
create function pg_temp.due(p_contact bigint, p_channel text, p_body text) returns bigint language sql as $$
  insert into scheduled_messages (client_id, conversation_id, contact_id, channel, subject, body, send_at, created_by)
  select k.client_id, v.id, k.id, p_channel, case when p_channel = 'email' then 'S' else '' end, p_body, now() - interval '1 minute', (select m from fx)
  from contacts k join conversations v on v.contact_id = k.id where k.id = p_contact
  returning id;
$$;
select pg_temp.due((select fay from fx), 'sms', 'Due one');
select pg_temp.due((select eli from fx), 'sms', 'Due two');
select pg_temp.due((select dee from fx), 'sms', 'Other client');
insert into scheduled_messages (client_id, conversation_id, contact_id, channel, body, send_at, created_by)
  select a, (select id from conversations where contact_id = ann), ann, 'sms', 'Not yet', now() + interval '1 hour', m from fx;

set local role service_role;
create temp table first_claim as select * from public.scheduled_messages_claim(10);
create temp table second_claim as select * from public.scheduled_messages_claim(10);
reset role;
select is((select count(*) from first_claim), 3::bigint, 'the first claim takes the three due rows of both clients, not the one due later');
select is((select count(*) from second_claim), 0::bigint, 'a second claim at once takes none of them');
select results_eq($$select distinct status, attempts, locked_until > now() from scheduled_messages where id in (select id from first_claim)$$,
  $$values ('sending', 1, true)$$, 'claimed: sending, one try, under a lease');
select ok((select prosrc ~ 'for update of s skip locked' from pg_proc where proname = 'scheduled_messages_claim'), 'the claim skips rows another claim holds');

-- a lease run out: taken again, then given up after 5 tries
update scheduled_messages set locked_until = now() - interval '1 second' where body = 'Due one';
set local role service_role;
select is((select attempts from public.scheduled_messages_claim(10) where body = 'Due one'), 2, 'a row whose lease ran out is taken again');
reset role;
update scheduled_messages set locked_until = now() - interval '1 second', attempts = 5 where body = 'Due one';
set local role service_role;
select is((select count(*) from public.scheduled_messages_claim(10)), 0::bigint, 'after 5 tries it is not handed out');
reset role;
select results_eq($$select status, error_code from scheduled_messages where body = 'Due one'$$, $$values ('failed', 'SEND_UNKNOWN')$$, 'it fails as not known whether it went');

-- the outcome, under the lease
create temp table two as select id, locked_until from scheduled_messages where body = 'Due two';
grant select on two to service_role;
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, body)
  select a, eli, 'sms', 'out', 'transactional', 'sent', 'twilio', 'Due two' from fx;
select is(public.scheduled_message_done((select a from fx), (select id from two), now(), 'sent', null, null, null), false, 'a stale lock changes nothing');
select is(public.scheduled_message_done((select c from fx), (select id from two), (select locked_until from two), 'sent', null, null, null), false, 'nor another client');
select is(public.scheduled_message_done((select a from fx), (select id from two), (select locked_until from two), 'sent', null,
                                        (select max(id) from messages where body = 'Due two'), null), true, 'sent, with its message');
reset role;
select results_eq($$select status, sent_message_id is not null, locked_until from scheduled_messages where body = 'Due two'$$, $$values ('sent', true, null::timestamptz)$$,
  'recorded as sent');
update scheduled_messages set status = 'sending', locked_until = now() + interval '1 minute' where body = 'Other client';
set local role service_role;
select throws_ok($$select public.scheduled_message_done((select c from fx), (select id from scheduled_messages where body = 'Other client'),
                   (select locked_until from scheduled_messages where body = 'Other client'), 'failed', null, null, null)$$, '22023', null, 'a failure needs its code');
select is(public.scheduled_message_done((select c from fx), (select id from scheduled_messages where body = 'Other client'),
          (select locked_until from scheduled_messages where body = 'Other client'), 'scheduled', 'CAP_SMS', null, now() + interval '1 day'), true,
          'held by the gate: scheduled again for its time');
reset role;
select results_eq($$select status, error_code, send_at > now() + interval '23 hours', attempts from scheduled_messages where body = 'Other client'$$,
  $$values ('scheduled', 'CAP_SMS', true, 0)$$, 'with the hold''s reason, and its tries start over');

-- STOP, Do not disturb and quiet hours before a row is handed out
delete from scheduled_messages;
select pg_temp.due((select ann from fx), 'sms', 'To a STOP');
select pg_temp.due((select cy from fx), 'email', 'To a DND');
select pg_temp.due((select bo from fx), 'sms', 'At night');
insert into private.sms_suppressions (client_id, phone_sha256, source) select a, private.phone_hash('+13125550111'), 'stop' from fx;
insert into contact_dnd (client_id, contact_id, channel, source) select a, cy, 'email', 'manual' from fx;
set local role service_role;
select is((select count(*) from public.scheduled_messages_claim(10)), 0::bigint, 'none of the three is handed out');
reset role;
select results_eq($$select status, error_code from scheduled_messages where body = 'To a STOP'$$, $$values ('cancelled', 'OPTED_OUT')$$, 'a STOP before it went cancels it');
select results_eq($$select status, error_code from scheduled_messages where body = 'To a DND'$$, $$values ('cancelled', 'DND')$$, 'Do not disturb on its channel cancels it');
select results_eq($$select status, error_code, send_at > now(), (send_at at time zone (select night from zones))::time in ('09:00', '12:00')
                    from scheduled_messages where body = 'At night'$$,
  $$values ('scheduled', 'QUIET_HOURS', true, true)$$, 'a text due in the contact''s night moves to their next allowed time, with why');

-- ---------------------------------------------------------------- apply_pack seeds the pack's saved replies once

insert into packs (key, version, archetype, name, definition)
  values ('zz-snip', 1, 'visit', 'Snippets', '{"key": "zz-snip", "version": 1, "name": "Snippets", "archetype": "visit", "pipelines": [], "fields": [], "tags": [],
                                     "segments": [], "compliance_flags": [], "extensions": {},
                                     "snippets": [{"name": "On my way", "body": "Pack body", "channel": "sms"},
                                                  {"folder": "Visits", "name": "Running late", "body": "Running 15 minutes late.", "channel": "sms"}]}');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select lives_ok($$select public.apply_pack((select a from fx), 'zz-snip', 1)$$, 'the owner applies a pack with saved replies');
select lives_ok($$select public.apply_pack((select a from fx), 'zz-snip', 1)$$, 'and again');
reset role;
select results_eq($$select name, folder, body, channel from snippets where client_id = (select a from fx) order by name$$,
  $$values ('On my way', null::text, 'Hi {{contact.first_name}}, I am on my way.', 'any'), ('Running late', 'Visits', 'Running 15 minutes late.', 'sms')$$,
  'each name once: the client''s own reply stays, the new one is added');

-- ---------------------------------------------------------------- security

select results_eq($$
  select p.proname::text collate "default", p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '') collate "default",
         has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname, p.proname) in (('public', 'scheduled_message_add'), ('public', 'scheduled_message_edit'), ('public', 'scheduled_message_cancel'),
                                   ('public', 'scheduled_messages_claim'), ('public', 'scheduled_message_done'), ('private', 'scheduled_message_check'),
                                   ('private', 'scheduled_quiet_until'), ('private', 'scheduled_message_mine'))
  order by 1$$,
  $$values ('scheduled_message_add', true, 'search_path=""', false, true, false), ('scheduled_message_cancel', true, 'search_path=""', false, true, false),
           ('scheduled_message_check', true, 'search_path=""', false, false, false), ('scheduled_message_done', true, 'search_path=""', false, false, true),
           ('scheduled_message_edit', true, 'search_path=""', false, true, false), ('scheduled_message_mine', true, 'search_path=""', false, false, false),
           ('scheduled_messages_claim', true, 'search_path=""', false, false, true), ('scheduled_quiet_until', true, 'search_path=""', false, false, false)$$,
  'every function a definer with an empty search_path; members call add, edit and cancel; only the service role drains');

select * from finish();
rollback;
