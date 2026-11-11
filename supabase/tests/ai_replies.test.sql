begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(92);

-- Self-contained (as reply_suggest.test.sql): every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R4c-2: business hours, the suggestion nonce and the unlock count, Auto-pilot and auto-suggest switches, the per-conversation pause,
-- the queue (claim, lease, done), the handover and the stored suggestion.
-- Fixtures (superuser; rolled back): agency 1: owner m (clients A, F funding, N no AI), staff s assigned to A; agency 2: owner m2 (client C).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'owner@c.example'),
  ('44444444-4444-4444-4444-444444444444', 'staff@a.example');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.c, v.p, 'America/Chicago', now() - interval '1 day' from agencies a
  join (values ('agency-1', 'A', null), ('agency-1', 'F', 'funding'), ('agency-1', 'N', null), ('agency-2', 'C', null)) v (n, c, p) on v.n = a.name;
insert into client_billing (client_id, ai_addon) select id, 'growth' from clients where name in ('A', 'F', 'C');
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, phone, owner_user_id)
  select id, 'Ann', '+13125550111', case when name = 'A' then '44444444-4444-4444-4444-444444444444'::uuid end from clients;
insert into contacts (client_id, first_name, phone) select id, 'Bo', '+13125550112' from clients where name = 'A';
-- one text in from each contact, so each has a conversation
insert into messages (client_id, contact_id, channel, direction, status, body) select client_id, id, 'sms', 'in', 'received', 'Hi' from contacts;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f, (select id from clients where name = 'N') as n,
       (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A' and k.first_name = 'Ann') as ann,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A' and k.first_name = 'Bo') as bo,
       (select v.id from conversations v join contacts k on k.id = v.contact_id join clients c on c.id = v.client_id where c.name = 'A' and k.first_name = 'Ann') as conv,
       (select v.id from conversations v join contacts k on k.id = v.contact_id join clients c on c.id = v.client_id where c.name = 'A' and k.first_name = 'Bo') as conv_bo,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2,
       '44444444-4444-4444-4444-444444444444'::uuid as s;
grant select on fx to authenticated, service_role, anon;

create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(uuid) to authenticated;

-- ---------------------------------------------------------------- business hours

select has_table('public', 'client_business_hours', 'client_business_hours exists');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select lives_ok(
  $$select public.business_hours_set((select a from fx), '[{"weekday":1,"opens":"08:00","closes":"12:00"},{"weekday":1,"opens":"13:00","closes":"17:00"},{"weekday":6,"opens":"09:00","closes":"12:00"}]')$$,
  'an owner saves the week');
select is((select count(*) from client_business_hours where client_id = (select a from fx)), 3::bigint, 'the owner reads the three ranges');
select throws_ok($$select public.business_hours_set((select a from fx), '[{"weekday":1,"opens":"08:00","closes":"12:00"},{"weekday":1,"opens":"11:00","closes":"17:00"}]')$$,
  'AR003', null, 'ranges that overlap on a day are refused');
select throws_ok($$select public.business_hours_set((select a from fx), '[{"weekday":2,"opens":"17:00","closes":"08:00"}]')$$, 'AR003', null, 'closing before opening is refused');
select throws_ok($$select public.business_hours_set((select a from fx), '[{"weekday":7,"opens":"08:00","closes":"12:00"}]')$$, 'AR003', null, 'a day that is not 0 to 6 is refused');
select throws_ok($$select public.business_hours_set((select a from fx), '[{"weekday":1,"opens":"8am","closes":"12:00"}]')$$, 'AR003', null, 'a time that is not HH:MM is refused');
select throws_ok($$insert into client_business_hours (client_id, weekday, opens, closes) values ((select a from fx), 3, '08:00', '09:00')$$, '42501', null, 'members never write the rows directly');
reset role;
select pg_temp.as_user((select s from fx));
set local role authenticated;
select is((select count(*) from client_business_hours), 3::bigint, 'assigned staff read the hours');
select throws_ok($$select public.business_hours_set((select a from fx), '[]')$$, 'CR007', null, 'staff cannot change them');
reset role;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select is((select count(*) from client_business_hours), 0::bigint, 'another agency reads none');
select throws_ok($$select public.business_hours_set((select a from fx), '[]')$$, '42501', null, 'another agency cannot change them');
reset role;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select lives_ok($$select public.business_hours_set((select a from fx), '[{"weekday":1,"opens":"08:00","closes":"17:00"}]')$$, 'saving again replaces the week');
select is((select count(*) from client_business_hours where client_id = (select a from fx)), 1::bigint, 'only the new range is kept');
reset role;

-- ---------------------------------------------------------------- messages: auto, the nonce, the sources

set local role service_role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, ai_assist, ai_sources)
  select (select a from fx), (select ann from fx), 'sms', 'out', 'transactional', 'sent', 'Auto', 'auto', '{"keys":["thread.messages"],"messages":[1]}';
reset role;
select is((select count(*) from messages where ai_assist = 'auto'), 1::bigint, 'auto is stored with its sources');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, status, body, ai_sources) select (select a from fx), (select ann from fx), 'sms', 'out', 'sent', 'x', '[1]'$$,
  '23514', null, 'sources are an object');
insert into messages (client_id, contact_id, channel, direction, status, body, ai_assist, ai_nonce, sent_by)
  values ((select a from fx), (select ann from fx), 'sms', 'out', 'sent', 'n', 'suggested', 'aaaaaaaa-0000-0000-0000-000000000001', (select m from fx));
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, status, body, ai_assist, ai_nonce) values ((select a from fx), (select ann from fx), 'sms', 'out', 'sent', 'n', 'edited', 'aaaaaaaa-0000-0000-0000-000000000001')$$,
  '23505', null, 'one suggestion marks at most one message');
select has_column('public', 'scheduled_messages', 'ai_assist', 'Send later keeps the suggestion''s mark');
select has_column('public', 'scheduled_messages', 'ai_nonce', 'and its nonce');

-- ---------------------------------------------------------------- the unlock count

-- 1 already (the nonce above); 2 more nonces; a delivered and a demo one; before the nonce: 3 by m to Ann by text the same day (one), the
-- same the next day (one), by email (one), by s (one); a failed one, an undelivered one, an inbound one and the auto one never count.
-- C356: a past day's rows at that day's local noon in the clients' America/Chicago, so 3 and 4 days ago are two local days whatever the
-- time (now() minus 3 and 4 days both fell on 2026-11-01, the 25-hour day DST ended, between 05:00Z and 06:00Z on 2026-11-05)
insert into messages (client_id, contact_id, channel, direction, status, body, ai_assist, ai_nonce, sent_by, created_at)
select (select a from fx), (select ann from fx), v.ch, 'out', v.st, 'x', v.aa, v.nonce::uuid, v.who::uuid,
  case when v.days = 0 then now() else ((now() at time zone 'America/Chicago')::date - v.days + time '12:00') at time zone 'America/Chicago' end
from (values
  ('sms', 'sent', 'edited', 'aaaaaaaa-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 0),
  ('sms', 'delivered', 'suggested', 'aaaaaaaa-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 0),
  ('sms', 'demo', 'suggested', 'aaaaaaaa-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 0),
  ('sms', 'sent', 'suggested', null, '11111111-1111-1111-1111-111111111111', 3),
  ('sms', 'delivered', 'edited', null, '11111111-1111-1111-1111-111111111111', 3),
  ('sms', 'sent', 'suggested', null, '11111111-1111-1111-1111-111111111111', 3),
  ('sms', 'sent', 'suggested', null, '11111111-1111-1111-1111-111111111111', 4),
  ('email', 'sent', 'suggested', null, '11111111-1111-1111-1111-111111111111', 3),
  ('sms', 'sent', 'suggested', null, '44444444-4444-4444-4444-444444444444', 3),
  ('sms', 'failed', 'suggested', 'aaaaaaaa-0000-0000-0000-000000000005', '11111111-1111-1111-1111-111111111111', 0),
  ('sms', 'undelivered', 'suggested', 'aaaaaaaa-0000-0000-0000-000000000006', '11111111-1111-1111-1111-111111111111', 0)
) v (ch, st, aa, nonce, who, days);
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is(public.ai_replies_unlock((select a from fx)), 8, 'one per nonce, and before the nonce one per member, contact, channel and day');
reset role;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select throws_ok($$select public.ai_replies_unlock((select a from fx))$$, '42501', null, 'another agency cannot read the count');
reset role;

-- ---------------------------------------------------------------- the switches

select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.ai_replies_set((select a from fx), true, false)$$, 'AR002', null, 'Auto-pilot stays locked under 20');
select lives_ok($$select public.ai_replies_set((select a from fx), false, true)$$, 'auto-suggest needs no count');
select is((select auto_suggest from client_ai_replies where client_id = (select a from fx)), true, 'members read the switch');
select throws_ok($$select public.ai_replies_set((select f from fx), false, true)$$, 'AR001', null, 'never for a funding client');
select throws_ok($$select public.ai_replies_set((select n from fx), false, true)$$, 'AR001', null, 'never for a client without AI');
select lives_ok($$select public.ai_replies_set((select f from fx), false, false)$$, 'turning both off is always allowed');
select throws_ok($$update client_ai_replies set auto_pilot = true$$, '42501', null, 'members never write the switch directly');
reset role;
insert into messages (client_id, contact_id, channel, direction, status, body, ai_assist, ai_nonce, sent_by)
  select (select a from fx), (select ann from fx), 'sms', 'out', 'sent', 'x', 'suggested', gen_random_uuid(), (select m from fx) from generate_series(1, 12);
select pg_temp.as_user((select s from fx));
set local role authenticated;
select throws_ok($$select public.ai_replies_set((select a from fx), true, true)$$, 'CR007', null, 'staff cannot change the switches');
reset role;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is(public.ai_replies_unlock((select a from fx)), 20, 'twenty sent now');
select lives_ok($$select public.ai_replies_set((select a from fx), true, true)$$, 'at 20 the owner turns Auto-pilot on');
select is((select auto_pilot from client_ai_replies where client_id = (select a from fx)), true, 'Auto-pilot is on');
reset role;
update agencies set is_demo = true where name = 'agency-1';
select pg_temp.as_user((select m from fx));
set local role authenticated;
select lives_ok($$select public.ai_replies_set((select a from fx), false, false)$$, 'a demo agency can turn the switches off');
select throws_ok($$select public.ai_replies_set((select a from fx), true, true)$$, 'AR001', null, 'never on for a demo agency');
reset role;
update agencies set is_demo = false where name = 'agency-1';
update client_ai_replies set auto_pilot = true, auto_suggest = true where client_id = (select a from fx);
-- review m8: only a switch going on is checked, so one that is on can always be turned off, even once the client lost AI
insert into client_ai_replies (client_id, auto_pilot, auto_suggest) values ((select n from fx), true, true);
select pg_temp.as_user((select m from fx));
set local role authenticated;
select lives_ok($$select public.ai_replies_set((select n from fx), false, true)$$, 'a client that lost AI turns Auto-pilot off, the other switch staying on');
select lives_ok($$select public.ai_replies_set((select n from fx), false, false)$$, 'and the other one off');
select throws_ok($$select public.ai_replies_set((select n from fx), false, true)$$, 'AR001', null, 'but never back on');
reset role;
-- re-review r1-8 (Q7): Auto-pilot already on is not checked against the count again (it fell under 20: a sent suggestion failed later)
update messages set status = 'failed' where id = (select min(id) from messages where client_id = (select a from fx) and ai_assist = 'suggested');
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is(public.ai_replies_unlock((select a from fx)), 19, 'the count fell to 19');
select lives_ok($$select public.ai_replies_set((select a from fx), true, false)$$, 'Auto-pilot already on stays on (the other switch turned off)');
reset role;
update messages set status = 'sent' where id = (select min(id) from messages where client_id = (select a from fx) and ai_assist = 'suggested');
update client_ai_replies set auto_pilot = true, auto_suggest = true where client_id = (select a from fx);

-- ---------------------------------------------------------------- pause here

select pg_temp.as_user((select s from fx));
set local role authenticated;
select lives_ok($$select public.conversation_ai_pause((select conv from fx), true)$$, 'a member pauses Auto-pilot in a conversation');
select is((select ai_pause from conversations where id = (select conv from fx)), 'paused', 'it reads paused');
select lives_ok($$select public.conversation_ai_pause((select conv from fx), false)$$, 'and turns it back on');
select is((select ai_pause from conversations where id = (select conv from fx)), null, 'no pause');
reset role;
select pg_temp.as_user((select m2 from fx));
set local role authenticated;
select throws_ok($$select public.conversation_ai_pause((select conv from fx), true)$$, 'CV001', null, 'another agency''s member reads it as not found');
reset role;

-- ---------------------------------------------------------------- the queue

set local role service_role;
select is(public.ai_reply_queue_add((select a from fx), (select ann from fx), 0), true, 'a text in queues the conversation when a switch is on');
select is(public.ai_reply_queue_add((select c from fx), (select k.id from contacts k where k.client_id = (select c from fx)), 0), false, 'nothing is queued with both switches off');
create temp table claimed1 as select (e ->> 'conversation_id')::bigint as conversation_id, (e ->> 'locked_until')::timestamptz as locked_until, (e ->> 'quiet_until')::timestamptz as quiet_until, (e ->> 'late')::boolean as late from jsonb_array_elements(public.ai_reply_claim(10)) e;
select is((select count(*) from claimed1), 1::bigint, 'the due conversation is claimed');
select is(jsonb_array_length(public.ai_reply_claim(10)), 0, 'a claimed one is not claimed again during its lease');
select is(public.ai_reply_queue_add((select a from fx), (select ann from fx), 0), true, 'a text during the lease queues it again');
select is(public.ai_reply_done((select a from fx), (select conversation_id from claimed1), (select locked_until from claimed1), null), false, 'done keeps a row queued again since the claim');
create temp table claimed2 as select (e ->> 'conversation_id')::bigint as conversation_id, (e ->> 'locked_until')::timestamptz as locked_until, (e ->> 'quiet_until')::timestamptz as quiet_until, (e ->> 'late')::boolean as late from jsonb_array_elements(public.ai_reply_claim(10)) e;
select is((select count(*) from claimed2), 1::bigint, 'it is claimed for the new text');
-- the plan's written reply, taken once per burst (Starter counts written replies)
reset role;
insert into client_plans (client_id, plan_key) values ((select a from fx), 'starter');
set local role service_role;
select is(public.ai_reply_take((select a from fx), (select conversation_id from claimed2), (select locked_until from claimed2), 101), 'ok', 'a burst takes a written reply');
select is(public.ai_reply_take((select a from fx), (select conversation_id from claimed2), (select locked_until from claimed2), 101), 'ok', 'a retry of the same burst reuses it');
select is((select used from usage_counters where client_id = (select a from fx) and metric = 'ai_messages'), 1::bigint, 'counted once');
select is(public.ai_reply_take((select a from fx), (select conversation_id from claimed2), (select locked_until from claimed2), 102), 'ok', 'a new burst takes another');
select is((select used from usage_counters where client_id = (select a from fx) and metric = 'ai_messages'), 2::bigint, 'counted for the new burst');
select throws_ok($$select public.ai_reply_take((select a from fx), (select conversation_id from claimed2), clock_timestamp(), 103)$$, 'AR004', null, 'a lost claim takes nothing');
select is(public.ai_reply_done((select a from fx), (select conversation_id from claimed2), (select locked_until from claimed2), null), true, 'done removes it');
select is((select row(quiet_until, late) from claimed2), row(null::timestamptz, false), 'a fresh burst outside quiet hours is neither quiet nor late');

-- Ruling EN358: a burst while the business is closed (or in the contact's quiet hours) waits for the morning, never past 12 hours after its
-- newest text; when the morning comes it is claimed for an answer, and at 12 hours it is claimed as late and handed over
select is(public.ai_reply_queue_add((select a from fx), (select ann from fx), 0), true, 'a text at night queues it');
create temp table claimed3 as select (e ->> 'conversation_id')::bigint as conversation_id, (e ->> 'locked_until')::timestamptz as locked_until from jsonb_array_elements(public.ai_reply_claim(10)) e;
create temp table morning as select clock_timestamp() + interval '8 hours' as at;
select is(public.ai_reply_done((select a from fx), (select conversation_id from claimed3), (select locked_until from claimed3), (select at from morning)), true, 'closed: done keeps it queued for the morning');
reset role;
select is((select row(due_at, locked_until, tries) from private.ai_reply_queue where conversation_id = (select conv from fx)), row((select at from morning), null::timestamptz, 0), 'due at the morning, let go');
set local role service_role;
select is(jsonb_array_length(public.ai_reply_claim(10)), 0, 'not claimed before the morning');
reset role;
update private.ai_reply_queue set queued_at = clock_timestamp() - interval '9 hours', due_at = clock_timestamp() - interval '1 second' where conversation_id = (select conv from fx);
set local role service_role;
create temp table claimed4 as select (e ->> 'conversation_id')::bigint as conversation_id, (e ->> 'locked_until')::timestamptz as locked_until, (e ->> 'late')::boolean as late from jsonb_array_elements(public.ai_reply_claim(10)) e;
select is((select row(conversation_id, late) from claimed4), row((select conv from fx), false), 'the next morning, 9 hours on, it is claimed to be answered');
select is(public.ai_reply_done((select a from fx), (select conversation_id from claimed4), (select locked_until from claimed4), clock_timestamp() + interval '2 days'), true, 'still closed: it waits again');
reset role;
select is((select due_at = queued_at + interval '12 hours' from private.ai_reply_queue where conversation_id = (select conv from fx)), true, 'never past 12 hours after its newest text');
update private.ai_reply_queue set queued_at = clock_timestamp() - interval '12 hours 1 minute', due_at = clock_timestamp() - interval '1 minute' where conversation_id = (select conv from fx);
set local role service_role;
create temp table claimed5 as select (e ->> 'conversation_id')::bigint as conversation_id, (e ->> 'locked_until')::timestamptz as locked_until, (e ->> 'late')::boolean as late from jsonb_array_elements(public.ai_reply_claim(10)) e;
select is((select row(conversation_id, late) from claimed5), row((select conv from fx), true), 'after 12 hours it is claimed as late');
select lives_ok($$select public.ai_reply_handover((select a from fx), (select conv from fx), 'late', 'Reply to Ann: it could not answer within 12 hours', 'late1')$$, 'a late burst is handed over');
select is(public.ai_reply_done((select a from fx), (select conversation_id from claimed5), (select locked_until from claimed5), null), true, 'and let go');
reset role;
select is((select ai_pause from conversations where id = (select conv from fx)), 'late', 'paused as late');
select is((select count(*) from tasks where contact_id = (select ann from fx) and title like 'Reply to Ann: it could not answer%'), 1::bigint, 'with the usual task');
-- back to before, for the handover section
delete from tasks where contact_id = (select ann from fx);
update conversations set ai_pause = null, ai_paused_at = null where id = (select conv from fx);
update contacts set tags = '{}' where id = (select ann from fx);
set local role service_role;
-- review m10 (S12): a contact with Do not disturb for texts is dropped at the claim, so no AI is spent on it
reset role;
insert into contact_dnd (client_id, contact_id, channel, source) values ((select a from fx), (select bo from fx), 'sms', 'manual');
set local role service_role;
select is(public.ai_reply_queue_add((select a from fx), (select bo from fx), 0), true, 'a text from a contact with Do not disturb is queued');
select is(jsonb_array_length(public.ai_reply_claim(10)), 0, 'and never handed out by the claim');
reset role;
select is((select count(*) from private.ai_reply_queue where conversation_id = (select conv_bo from fx)), 0::bigint, 'its row is dropped');
delete from contact_dnd where contact_id = (select bo from fx);
set local role service_role;
-- re-review r1-7 and r1-8 (Q5): a burst given up after 3 tries is handed over only where Auto-pilot would answer: never in a conversation a
-- person paused, nor within 24 hours of a team member's reply; otherwise it is ('failed', with the usual task)
reset role;
create function pg_temp.give_up() returns void language sql as $$
  insert into private.ai_reply_queue (conversation_id, client_id, queued_at, due_at, locked_until, tries)
  values ((select conv from fx), (select a from fx), now(), now(), clock_timestamp() - interval '1 second', 3);
$$;
-- the suggested replies sent to Ann above are a member's messages: a day old here, so each case below tests one thing
update messages set created_at = now() - interval '25 hours' where contact_id = (select ann from fx) and direction = 'out' and sent_by is not null;
update conversations set ai_pause = 'paused', ai_paused_at = now() where id = (select conv from fx);
select pg_temp.give_up();
set local role service_role;
select is(jsonb_array_length(public.ai_reply_claim(10)), 0, 'a burst tried 3 times is given up');
reset role;
select is((select ai_pause from conversations where id = (select conv from fx)), 'paused', 'in a conversation a person paused it is not handed over');
select is((select count(*) from tasks where contact_id = (select ann from fx)), 0::bigint, 'and no task is made');
update conversations set ai_pause = null, ai_paused_at = null where id = (select conv from fx);
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, sent_by)
values ((select a from fx), (select ann from fx), 'sms', 'out', 'transactional', 'sent', 'On it.', (select m from fx));
select pg_temp.give_up();
set local role service_role;
select is(jsonb_array_length(public.ai_reply_claim(10)), 0, 'given up again');
reset role;
select is((select ai_pause from conversations where id = (select conv from fx)), null, 'within 24 hours of a team member''s reply it is not handed over');
select is((select count(*) from tasks where contact_id = (select ann from fx)), 0::bigint, 'and no task is made');
update messages set created_at = now() - interval '25 hours' where contact_id = (select ann from fx) and body = 'On it.';
select pg_temp.give_up();
set local role service_role;
select is(jsonb_array_length(public.ai_reply_claim(10)), 0, 'given up a third time');
reset role;
select is((select ai_pause from conversations where id = (select conv from fx)), 'failed', 'otherwise it is handed over as failed');
select is((select count(*) from tasks where contact_id = (select ann from fx) and title = 'Reply to Ann: it could not answer after 3 tries'), 1::bigint, 'with the usual task');
-- back to before, for the handover section
delete from tasks where contact_id = (select ann from fx);
delete from messages where contact_id = (select ann from fx) and body = 'On it.';
update conversations set ai_pause = null, ai_paused_at = null where id = (select conv from fx);
update contacts set tags = '{}' where id = (select ann from fx);
set local role service_role;
select throws_ok($$select * from private.ai_reply_queue$$, '42501', null, 'the queue is private');
reset role;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.ai_reply_claim(1)$$, '42501', null, 'members cannot claim');
reset role;

-- ---------------------------------------------------------------- the handover

set local role service_role;
select lives_ok($$select public.ai_reply_handover((select a from fx), (select conv from fx), 'person', 'Reply to Ann: asked for a person', 'm1')$$, 'a handover');
select lives_ok($$select public.ai_reply_handover((select a from fx), (select conv from fx), 'person', 'Reply to Ann: asked for a person', 'm1')$$, 'the same handover again');
reset role;
select is((select ai_pause from conversations where id = (select conv from fx)), 'person', 'the conversation is paused with its reason');
select is((select tags from contacts where id = (select ann from fx)), array['needs_a_person'], 'the contact has the tag once');
select is((select array_agg(assignee_user_id) from tasks where contact_id = (select ann from fx)), array[(select s from fx)], 'one task, for the contact''s owner');
set local role service_role;
select public.ai_reply_handover((select a from fx), (select conv_bo from fx), 'limit', 'Reply to Bo', 'm2');
reset role;
select is((select array_agg(assignee_user_id) from tasks where contact_id = (select bo from fx)), array[(select m from fx)], 'unassigned: a task for each agency owner');

-- ---------------------------------------------------------------- the stored suggestion

insert into conversation_suggestions (conversation_id, client_id, body, nonce) values ((select conv from fx), (select a from fx), 'Yes, Thursday.', gen_random_uuid());
select pg_temp.as_user((select s from fx));
set local role authenticated;
select is((select count(*) from conversation_suggestions), 1::bigint, 'members read the suggestion');
reset role;

select * from finish();
rollback;
