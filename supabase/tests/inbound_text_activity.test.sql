begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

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

-- Task 102 (C138): a customer's text is a line on the contact's timeline ({"message_id": n}, as message_finish writes an outbound one),
-- written by the inbound_message_activity trigger where the text is stored; the backfill adds the lines of texts stored before, once.
-- Fixtures (superuser; rolled back at the end): client A with contact k.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name) select id, 'A' from agencies;
insert into contacts (client_id, first_name, phone) select id, 'k', '+12125550123' from clients;
create temp table fx as select (select id from clients) as a, (select id from contacts) as k;
grant select on fx to service_role;

-- the timeline lines that point at the message with this provider id
create function pg_temp.lines(p_provider_id text) returns setof activities language sql as $$
  select a.* from activities a join messages m on a.body -> 'message_id' = to_jsonb(m.id) where m.provider_id = p_provider_id
$$;

-- texts as handleInboundSms stores them (service role): a reply, the opt-out keywords as they came, one with a number to mask, one from a
-- number no contact has
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body)
  select a, k, 'sms', 'in', 'received', 'twilio', v.id, v.body from fx, (values ('SMr', 'Yes, Tuesday works'), ('SMstop', 'STOP'),
    ('SMstart', 'START'), ('SMhelp', 'HELP'), ('SMssn', 'my SSN 078-05-1120')) v (id, body);
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body)
  select a, null, 'sms', 'in', 'received', 'twilio', 'SMnone', 'Hi' from fx;
reset role;

select results_eq(
  $$select client_id, contact_id, type, body, opportunity_id, actor_user_id, created_at from pg_temp.lines('SMr')$$,
  $$select a, k, 'sms', jsonb_build_object('message_id', m.id), null::bigint, null::uuid, m.created_at from fx, messages m where m.provider_id = 'SMr'$$,
  'an inbound text makes exactly one timeline line, as an outbound one is written, at the time it was stored');
select is((select array_agg(m.provider_id || ':' || (select count(*) from pg_temp.lines(m.provider_id)) order by m.id) from messages m
           where m.provider_id in ('SMstop', 'SMstart', 'SMhelp')),
  array['SMstop:1', 'SMstart:1', 'SMhelp:1'], 'STOP, START and HELP show too');
select is((select count(*) from pg_temp.lines('SMssn')), 1::bigint, 'a masked text still gets its line');
select is((select body from messages where provider_id = 'SMssn'), 'my SSN [number removed]', 'and the line shows the stored, masked body');
select is((select count(*) from pg_temp.lines('SMnone')), 0::bigint, 'a text from a number no contact has makes no line');

-- outbound: the trigger writes nothing; a one-off message's line is message_finish's alone
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, body, request_id)
  select a, k, 'sms', 'out', 'transactional', 'sending', 'twilio', null, 'See you Tuesday', gen_random_uuid() from fx;
reset role;
select is((select count(*) from activities a, messages m where m.body = 'See you Tuesday' and a.body -> 'message_id' = to_jsonb(m.id)), 0::bigint,
  'an outbound text makes no line when stored');
set local role service_role;
select ok(message_finish(a, (select id from messages where body = 'See you Tuesday'), 'sent', 'SMout', null), 'the send finishes') from fx;
reset role;
select is((select count(*) from pg_temp.lines('SMout')), 1::bigint, 'a sent outbound text has message_finish''s one line, none extra');

-- the backfill: texts stored before the trigger (the trigger off, as before Task 102), one of them days ago
alter table messages disable trigger inbound_message_activity;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body, created_at)
  select a, k, 'sms', 'in', 'received', 'ghl', v.id, v.body, now() - v.age from fx,
    (values ('gold', 'Can you come Friday?', interval '3 days'), ('gstop', 'stop', interval '2 days')) v (id, body, age);
alter table messages enable trigger inbound_message_activity;
select is(private.inbound_message_activities_backfill(), 2, 'the backfill adds the two missing lines');
select is(private.inbound_message_activities_backfill(), 0, 'run again, it adds nothing');
select results_eq(
  $$select provider_id, (select count(*) from pg_temp.lines(m.provider_id)), (select l.created_at from pg_temp.lines(m.provider_id) l) = m.created_at
    from messages m where m.direction = 'in' and m.contact_id is not null order by m.id$$,
  $$values ('SMr', 1::bigint, true), ('SMstop', 1, true), ('SMstart', 1, true), ('SMhelp', 1, true), ('SMssn', 1, true), ('gold', 1, true),
           ('gstop', 1, true)$$,
  'every inbound text has exactly one line, at the time it came');
select is((select count(*) from pg_temp.lines('SMout')), 1::bigint, 'the backfill leaves outbound lines alone');

select * from finish();
rollback;
