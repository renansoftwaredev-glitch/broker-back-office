begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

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

-- Task F2-N (Ruling EN962): a funding account may text through its own Twilio account as well as GoHighLevel; only the provider rule
-- lifts. Gate 2a's content rules stay for funding whatever the provider (status updates and appointment reminders from their templates,
-- a contact with a deal, text consent, STOP, quiet hours), funding is never offered by text, the demo guard still blocks, and credit
-- repair still texts through GoHighLevel only. Texts to the team and "Bring your own number" follow the same provider rule
-- (private.twilio_off; staff_alerts.test.sql and number_porting.test.sql hold their other cases).
-- Fixtures (superuser; rolled back at the end): M = owner of agency 1.
--   F (funding), R (credit repair), D (funding, a typed demo prospect's): text through Twilio, A2P approved through Twilio.
--   Contacts, each with a deal, a phone and an email, in a zone where texts may go now unless said: F: f1 (text consent), fn (none),
--   fq (text consent, in a zone where it is night now); R: r1, D: d1 (text consent).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select a.id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies a;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/Chicago', v.p, now() - interval '1 day' from agencies a, (values ('F', 'funding'), ('R', 'credit-repair'), ('D', 'funding')) v (n, p);
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Funding', 'other' from clients where name = 'D';
-- a place's zone where the hour now is between p_from and p_to: 13 to 18 is inside the texting window every day (9 to 20, Sunday from 12)
create function pg_temp.zone_at(p_from int, p_to int) returns text language sql as $$
  select z.name from pg_timezone_names z
  where z.name ~ '^(America|Europe|Asia|Africa|Australia|Pacific|Atlantic)/[A-Za-z_]+$' and extract(hour from now() at time zone z.name) between p_from and p_to
  order by z.name limit 1
$$;
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone, email, timezone)
  select c.id, v.f, v.p, v.f || '@example.test', case when v.f = 'fq' then pg_temp.zone_at(1, 5) else pg_temp.zone_at(13, 18) end from clients c join (values
    ('F', 'f1', '+12125550501'), ('F', 'fn', '+12125550502'), ('F', 'fq', '+12125550503'), ('R', 'r1', '+12125550601'), ('D', 'd1', '+12125550701')) v (cn, f, p) on v.cn = c.name;
set local engine.bulk = off;
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select client_id, id, 'sms', 'transactional', 'granted', now() - interval '2 days' from contacts where first_name <> 'fn';
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select client_id, id, 'sms', 'marketing', 'granted', now() - interval '2 days' from contacts where first_name = 'f1';
insert into messaging_settings (client_id, sms_provider, email_provider, a2p_status, a2p_provider)
  select id, 'twilio', 'gmail', 'approved', 'twilio' from clients;
insert into pipelines (client_id, key, name) select id, 'files', 'Files' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'file' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;
insert into workflows (client_id, name, draft, trigger_kinds) select id, 'W', '{}', '{contact.created}' from clients where name = 'F';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'R') as r, (select id from clients where name = 'D') as d,
       (select id from contacts where first_name = 'f1') as f1, (select id from contacts where first_name = 'fn') as fn,
       (select id from contacts where first_name = 'fq') as fq, (select id from contacts where first_name = 'r1') as r1,
       (select id from contacts where first_name = 'd1') as d1, (select id from workflows where name = 'W') as w;
grant select on fx to service_role;

-- send: a transactional text as sendOneOff builds it for a queued client message, through Twilio, the engine's own (no person)
create function pg_temp.send(p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('channel', 'sms', 'purpose', 'transactional', 'subject', '', 'body', 'Hi, an update on your file.',
                            'provider', 'twilio', 'request_id', gen_random_uuid(), 'content_class', 'status') || p_extra
$$;
-- texted: message_begin's answer for a text to that contact, less first_sms
create function pg_temp.texted(p_client bigint, p_contact bigint, p_extra jsonb default '{}') returns jsonb language sql as $$
  select public.message_begin(p_client, p_contact, pg_temp.send(p_extra)) - 'first_sms' - 'message_id' - 'to'
$$;
-- gate: the send gate for a text of this purpose and message type, with or without a template key
create function pg_temp.gate(p_client bigint, p_contact bigint, p_purpose text, p_class text, p_template text default 'status_update') returns jsonb language sql as $$
  select private.send_gate(p_client, p_contact, 'sms', p_purpose, null, null, p_class, false, now(), null, p_template) - 'first_sms'
$$;
grant execute on function pg_temp.send(jsonb), pg_temp.texted(bigint, bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- a funding text through Twilio, within gate 2a
set local role service_role;
select is(pg_temp.texted((select f from fx), (select f1 from fx), '{"template": "status_update"}'), '{"go": true}',
  'a funding status update from its template, with text consent, goes by text through Twilio');
select is(pg_temp.texted((select f from fx), (select f1 from fx), '{"template": "appointment_reminder", "content_class": "appointment"}'), '{"go": true}',
  'a funding appointment reminder from its template goes by text through Twilio');
select is((select array_agg(m.provider || ' ' || m.status order by m.id) from messages m where m.contact_id = (select f1 from fx)), array['twilio sending', 'twilio sending'],
  'each began as a Twilio text');
select is(pg_temp.texted((select f from fx), (select fn from fx), '{"template": "status_update"}'),
  '{"go": false, "decision": "block", "reason": "NO_CONSENT", "fallback": "email"}', 'without text consent it goes by email');
select is(pg_temp.texted((select f from fx), (select fq from fx), '{"template": "status_update"}') ->> 'reason', 'QUIET_HOURS',
  'at night in the contact''s zone it waits (quiet hours)');
reset role;

-- ---------------------------------------------------------------- funding is never offered by text, whatever the provider
select is(pg_temp.gate((select f from fx), (select f1 from fx), 'marketing', 'status'), '{"decision": "block", "reason": "SMS_CONTENT_CLASS", "fallback": "email"}',
  'a funding marketing text through Twilio is refused, though the contact agreed to marketing texts');
select is(pg_temp.gate((select f from fx), (select f1 from fx), 'transactional', 'offer', 'renewal_ready') ->> 'reason', 'SMS_CONTENT_CLASS',
  'an "other funding" offer through Twilio is refused');
select is(pg_temp.gate((select f from fx), (select f1 from fx), 'transactional', 'status', 'offer_ready') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED',
  'a funding template other than a status update or a reminder is refused');
select is(private.send_gate((select f from fx), (select f1 from fx), 'sms', 'transactional', (select w from fx), null, 'status', false, now(), null::jsonb) ->> 'reason',
  'FUNDING_TEXT_NOT_ALLOWED', 'a workflow text (no template) is refused');
update messaging_settings set sms_provider = 'ghl', a2p_provider = 'ghl' where client_id = (select f from fx);
select is(pg_temp.gate((select f from fx), (select f1 from fx), 'transactional', 'status') ->> 'decision', 'send', 'GoHighLevel still texts a funding status update');
select is(pg_temp.gate((select f from fx), (select f1 from fx), 'marketing', 'status') ->> 'reason', 'SMS_CONTENT_CLASS', '... and still refuses its marketing text');
update messaging_settings set sms_provider = 'telnyx', a2p_provider = 'telnyx' where client_id = (select f from fx);
select is(pg_temp.gate((select f from fx), (select f1 from fx), 'transactional', 'status') ->> 'reason', 'SMS_PROVIDER_NOT_ALLOWED',
  'only Twilio and GoHighLevel are open to funding');
update messaging_settings set sms_provider = 'twilio', a2p_provider = 'twilio' where client_id = (select f from fx);

-- ---------------------------------------------------------------- credit repair and demo clients exactly as before
select is(pg_temp.gate((select r from fx), (select r1 from fx), 'transactional', 'status', null), '{"decision": "block", "reason": "SMS_PROVIDER_NOT_ALLOWED", "fallback": "email"}',
  'a credit-repair text through Twilio is still refused and offers email');
select is(pg_temp.gate((select d from fx), (select d1 from fx), 'transactional', 'status'), '{"decision": "block", "reason": "DEMO_CLIENT", "fallback": "none"}',
  'a demo funding client''s text through Twilio is blocked (the demo guard)');

-- ---------------------------------------------------------------- the provider rule, one place
select has_function('private', 'twilio_off', array['bigint'], 'private.twilio_off(bigint) exists');
select is((select array_agg(c.name order by c.name) from clients c where private.twilio_off(c.id)), array['R'], 'only credit repair may not use Twilio');
select is(private.twilio_off(null), false, 'no client: not off');
select ok(not exists (select 1 from information_schema.routine_privileges p
                      where p.routine_schema = 'private' and p.routine_name = 'twilio_off' and p.grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')),
  'twilio_off: no API role may run it');
select is(private.staff_texts_off((select f from fx)), null, 'a funding account with Twilio texts its team');

select * from finish();
rollback;
