begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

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

-- One-off customer messages (engine Task 38): message_begin and message_finish, the gate without a run. Fixtures (superuser; rolled
-- back at the end):
-- M = owner of agency 1   O = outsider (no agency)
-- Clients (agency 1, back-dated one day, EF10): A texts through Twilio, A2P approved; B (another client); X (in Deleted).
-- Contacts of A: k (phone, email; transactional SMS granted), so (phone, email; transactional SMS revoked: opted out), ne (no email).
-- Contact of B: bk.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('99999999-9999-9999-9999-999999999999');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies a;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.n, 'America/Chicago', now() - interval '1 day' from agencies a, (values ('A'), ('B'), ('X')) v (n);
update clients set deleted_at = now() where name = 'X';
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone, email, timezone)
  select c.id, v.f, v.p, v.e, 'America/Chicago' from clients c join (values
    ('A', 'k', '+12125550123', 'k@example.test'),
    ('A', 'so', '+12125550124', 'so@example.test'),
    ('A', 'ne', '+12125550125', null),
    ('B', 'bk', '+12125550126', 'bk@example.test'),
    ('X', 'xk', '+12125550127', 'xk@example.test')) v (cn, f, p, e) on v.cn = c.name;
set local engine.bulk = off;
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select client_id, id, 'sms', 'transactional', 'granted', now() - interval '2 days' from contacts
  union all
  select client_id, id, 'sms', 'transactional', 'revoked', now() - interval '1 day' from contacts where first_name = 'so';
insert into messaging_settings (client_id, sms_provider, email_provider, a2p_status, a2p_provider)
  select id, 'twilio', 'gmail', 'approved', 'twilio' from clients where name in ('A', 'X');

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'X') as x,
       (select id from contacts where first_name = 'k') as k, (select id from contacts where first_name = 'so') as so,
       (select id from contacts where first_name = 'ne') as ne, (select id from contacts where first_name = 'bk') as bk,
       (select id from contacts where first_name = 'xk') as xk;
grant select on fx to service_role;

create function pg_temp.send(p_channel text, p_request text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('channel', p_channel, 'purpose', 'transactional', 'subject', 'Hello', 'body', 'Your visit is confirmed.',
                            'provider', 'gmail', 'request_id', p_request, 'user_id', '11111111-1111-1111-1111-111111111111') || p_extra
$$;
grant execute on function pg_temp.send(text, text, jsonb) to service_role;

set local role service_role;

-- ---------------------------------------------------------------- the gate

select is(message_begin((select a from fx), (select so from fx), pg_temp.send('sms', 'aaaaaaaa-0000-4000-8000-000000000001')) - 'first_sms',
          '{"go": false, "decision": "block", "reason": "OPTED_OUT", "fallback": "email"}'::jsonb,
          'message_begin runs the gate and refuses a contact who opted out, offering email');
select is(message_begin((select a from fx), (select ne from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000002')) ->> 'reason', 'NO_EMAIL',
          'an email to a contact with no address is refused');
select is((select count(*) from messages where client_id = (select a from fx)), 0::bigint, 'a refused message writes nothing');

-- ---------------------------------------------------------------- a message, once per request

create temp table kept as
select message_begin((select a from fx), (select k from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000003')) as r;
select is((select (r ->> 'go')::boolean from kept), true, 'an email the gate lets through begins');
select is((select r -> 'to' from kept), '"k@example.test"'::jsonb, 'it goes to the address the gate checked');
select is((select array[m.channel, m.direction, m.purpose, m.status, m.provider, m.subject, m.body, m.request_id::text, m.sent_by::text]
           from messages m where m.id = (select (r ->> 'message_id')::bigint from kept)),
          array['email', 'out', 'transactional', 'sending', 'gmail', 'Hello', 'Your visit is confirmed.', 'aaaaaaaa-0000-4000-8000-000000000003',
                '11111111-1111-1111-1111-111111111111'],
          'the message is recorded with its request and the member who sent it');
select ok((select enrollment_id is null and step_run_id is null from messages where id = (select (r ->> 'message_id')::bigint from kept)),
          'it belongs to no run');
select is(message_begin((select a from fx), (select k from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000003')),
          jsonb_build_object('existing', 'sending', 'message_id', (select (r ->> 'message_id')::bigint from kept)),
          'the same request again (a double click) answers the first message');
select is((select count(*) from messages where client_id = (select a from fx)), 1::bigint, 'and makes no second message');

-- ---------------------------------------------------------------- finish

select ok(message_finish((select a from fx), (select (r ->> 'message_id')::bigint from kept), 'sent', 'gm-1', null), 'a sent message is finished');
select ok(not message_finish((select a from fx), (select (r ->> 'message_id')::bigint from kept), 'sent', 'gm-1', null), 'twice changes nothing');
select is((select array[status, provider_id] from messages where id = (select (r ->> 'message_id')::bigint from kept)), array['sent', 'gm-1'],
          'the message is sent with the provider''s id');
select ok((select sent_at is not null from messages where id = (select (r ->> 'message_id')::bigint from kept)), 'with the time it was sent');
reset role;
select is((select array[type, body ->> 'message_id'] from activities where contact_id = (select k from fx)),
          array['email', (select r ->> 'message_id' from kept)], 'the contact''s timeline shows it');
select is((select count(*) from private.automation_events where kind = 'team.replied' and contact_id = (select k from fx) and source = 'db'),
          1::bigint, 'a member''s message emits team.replied for the contact once');
set local role service_role;

create temp table lost as
select message_begin((select a from fx), (select k from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000004')) as r;
select ok(message_finish((select a from fx), (select (r ->> 'message_id')::bigint from lost), 'failed', null, 'GMAIL_REFUSED'), 'a refused send is finished');
select is((select array[status, error_code] from messages where id = (select (r ->> 'message_id')::bigint from lost)), array['failed', 'GMAIL_REFUSED'],
          'as failed, with its code');
create temp table auto as
select message_begin((select a from fx), (select k from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000005', '{"user_id": null}')) as r;
select ok(message_finish((select a from fx), (select (r ->> 'message_id')::bigint from auto), 'sent', 'demo', null), 'a message sent by no member is finished');
reset role;
select is((select array[status] from messages where id = (select (r ->> 'message_id')::bigint from auto)), array['demo'], 'a demo send is recorded as demo');
select is((select count(*) from private.automation_events where kind = 'team.replied'), 1::bigint,
          'only a member''s message counts as a team reply, and a failed one never');
set local role service_role;

-- Task R4c-2: Auto-pilot's mark and what it used are written with the message as it begins, before any provider call, and stay on a
-- failed send (an email here: the gate holds no email for quiet hours, so the test does not depend on the time of day). AIO-1 fix round 1:
-- Auto-pilot's own send needs Auto-pilot on (message_begin refuses AI002 otherwise), as it is for every Auto-pilot answer
insert into client_ai_replies (client_id, auto_pilot, auto_suggest) values ((select a from fx), true, false) on conflict (client_id) do update set auto_pilot = true;
create temp table marked as
select message_begin((select a from fx), (select k from fx),
                     pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000009',
                                  jsonb_build_object('user_id', null, 'ai_assist', 'auto', 'ai_sources', '{"keys": ["thread.messages"], "messages": [7]}'::jsonb,
                                                     'reply_to', (select max(id) from messages where contact_id = (select k from fx))))) as r;
reset role;
select is((select array[status, ai_assist, ai_sources ->> 'keys'] from messages where id = (select (r ->> 'message_id')::bigint from marked)),
          array['sending', 'auto', '["thread.messages"]'], 'an Auto-pilot message is marked, with what it used, as it begins');
set local role service_role;
select ok(message_finish((select a from fx), (select (r ->> 'message_id')::bigint from marked), 'failed', null, 'TWILIO_21211'), 'its send fails');
reset role;
select is((select array[status, ai_assist] from messages where id = (select (r ->> 'message_id')::bigint from marked)), array['failed', 'auto'],
          'a failed Auto-pilot message keeps its mark');
set local role service_role;
select throws_ok($$select message_begin((select a from fx), (select k from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000010', '{"ai_assist": "suggested", "ai_sources": {}}'))$$,
                 '22023', null, 'only Auto-pilot''s own send is marked as it begins (a suggestion''s mark comes after)');
select throws_ok($$select message_begin((select a from fx), (select k from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000011', '{"user_id": null, "ai_assist": "auto"}'))$$,
                 '22023', null, 'an Auto-pilot mark needs what it used');
select throws_ok($$select message_begin((select a from fx), (select k from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000012', '{"user_id": null, "ai_assist": "auto", "ai_sources": {}}'))$$,
                 '22023', null, 'and the text it answers');
-- review I3: a team member's message after the text it answers stops an Auto-pilot send, under the contact's send lock
reset role;
create temp table answered as select max(id) as id from messages where contact_id = (select k from fx);
grant select on answered to service_role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, sent_by)
values ((select a from fx), (select k from fx), 'email', 'out', 'transactional', 'sent', 'On it.', '11111111-1111-1111-1111-111111111111');
set local role service_role;
select is(message_begin((select a from fx), (select k from fx),
                        pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000013', jsonb_build_object('user_id', null, 'ai_assist', 'auto', 'ai_sources', '{}'::jsonb, 'reply_to', (select id from answered)))),
          '{"go": false, "decision": "block", "reason": "STAFF_REPLIED"}', 'a team member replied after the text: the Auto-pilot send is stopped');
-- re-review r1-8 (Q2): only a team member's message stops it: a workflow's (no sender) after the text does not
reset role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, body)
values ((select a from fx), (select k from fx), 'email', 'out', 'transactional', 'sent', 'Your visit is Thursday.');
set local role service_role;
select is(message_begin((select a from fx), (select k from fx),
                        pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000015', jsonb_build_object('user_id', null, 'ai_assist', 'auto', 'ai_sources', '{}'::jsonb, 'reply_to', (select max(id) from messages where contact_id = (select k from fx) and sent_by is not null)))) ->> 'go',
          'true', 'a workflow''s message after the text does not stop it');
select is(message_begin((select a from fx), (select k from fx),
                        pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000014', jsonb_build_object('user_id', null, 'ai_assist', 'auto', 'ai_sources', '{}'::jsonb, 'reply_to', (select max(id) from messages where contact_id = (select k from fx))))) ->> 'go',
          'true', 'nothing after the text it answers: it goes');

-- ---------------------------------------------------------------- refusals

select throws_ok($$select message_finish((select a from fx), 1, 'done', null, null)$$, '22023', null, 'the status is sent, failed or unknown');
select throws_ok($$select message_begin((select a from fx), (select bk from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000006'))$$, '23503', null,
                 'a contact of another client is refused');
select throws_ok($$select message_begin((select x from fx), (select xk from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000007'))$$, '23503', null,
                 'a client in Deleted sends nothing');
select throws_ok($$select message_begin((select a from fx), (select k from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000008', '{"purpose": "internal"}'))$$,
                 '22023', null, 'a one-off message is for a customer, never a staff notice');
select throws_ok($$select message_begin((select a from fx), (select k from fx), pg_temp.send('email', 'aaaaaaaa-0000-4000-8000-000000000009', '{"user_id": "99999999-9999-9999-9999-999999999999"}'))$$,
                 'EN001', null, 'a person who does not work on the client cannot be its sender');
reset role;

select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.message_begin(bigint, bigint, jsonb)', 'execute')
              or has_function_privilege(r, 'public.message_finish(bigint, bigint, text, text, text)', 'execute')), array['service_role'],
  'only the server begins and finishes one-off messages');

select * from finish();
rollback;
