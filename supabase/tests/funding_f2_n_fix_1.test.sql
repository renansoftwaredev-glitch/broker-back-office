begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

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

-- Task F2-N fix round 1 (Ruling EN968; Renan: "Yes i should be able to text call anyone i want"): a person's own typed text on a funding
-- account (message_begin's `typed`, which server code passes only for the composer's and the contact page's Send and Send later) goes,
-- through Twilio or GoHighLevel, to any contact who agreed to texts, unless it reads as an offer (private.funding_offer_words:
-- FUNDING_TEXT_OFFER, by email). STOP, A2P, quiet hours, the caps and the demo block still apply. Workflow, system and untyped texts on
-- funding stay as before (FUNDING_TEXT_NOT_ALLOWED); credit repair is unchanged. Review M2: the stored comments name the provider rule.
-- Fixtures (superuser; rolled back at the end): M = owner of agency 1.
--   F (funding) and D (funding, a typed demo prospect's) text through Twilio, R (credit repair) through GoHighLevel, A2P approved.
--   F: f1 (a deal, text consent), f2 (text consent, no deal), fn (no consent), fs (texted STOP), fq (text consent, night now);
--   R: r1 (a deal, text consent), r2 (text consent, no deal); D: d1 (text consent).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select a.id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies a;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/Chicago', v.p, now() - interval '1 day' from agencies a, (values ('F', 'funding'), ('R', 'credit-repair'), ('D', 'funding')) v (n, p);
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Funding', 'other' from clients where name = 'D';
create function pg_temp.zone_at(p_from int, p_to int) returns text language sql as $$
  select z.name from pg_timezone_names z
  where z.name ~ '^(America|Europe|Asia|Africa|Australia|Pacific|Atlantic)/[A-Za-z_]+$' and extract(hour from now() at time zone z.name) between p_from and p_to
  order by z.name limit 1
$$;
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone, email, timezone)
  select c.id, v.f, v.p, v.f || '@example.test', case when v.f = 'fq' then pg_temp.zone_at(1, 5) else pg_temp.zone_at(13, 18) end from clients c join (values
    ('F', 'f1', '+12125550801'), ('F', 'f2', '+12125550802'), ('F', 'fn', '+12125550803'), ('F', 'fs', '+12125550804'), ('F', 'fq', '+12125550805'),
    ('R', 'r1', '+12125550901'), ('R', 'r2', '+12125550902'), ('D', 'd1', '+12125551001')) v (cn, f, p) on v.cn = c.name;
set local engine.bulk = off;
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select client_id, id, 'sms', 'transactional', 'granted', now() - interval '2 days' from contacts where first_name <> 'fn';
insert into messaging_settings (client_id, sms_provider, email_provider, a2p_status, a2p_provider)
  select id, v.p, 'gmail', 'approved', v.p from clients join (values ('F', 'twilio'), ('R', 'ghl'), ('D', 'twilio')) v (n, p) on v.n = clients.name;
insert into pipelines (client_id, key, name) select id, 'files', 'Files' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'file' from pipelines p join pipeline_stages s on s.pipeline_id = p.id
  join contacts k on k.client_id = p.client_id and k.first_name in ('f1', 'fn', 'fs', 'fq', 'r1', 'd1');
insert into private.sms_suppressions (client_id, phone_sha256, source) select client_id, private.phone_hash(phone), 'stop' from contacts where first_name = 'fs';
insert into workflows (client_id, name, draft, trigger_kinds) select id, 'W', '{}', '{contact.created}' from clients where name = 'F';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'R') as r, (select id from clients where name = 'D') as d,
       (select id from contacts where first_name = 'f1') as f1, (select id from contacts where first_name = 'f2') as f2,
       (select id from contacts where first_name = 'fn') as fn, (select id from contacts where first_name = 'fs') as fs,
       (select id from contacts where first_name = 'fq') as fq, (select id from contacts where first_name = 'r1') as r1,
       (select id from contacts where first_name = 'r2') as r2, (select id from contacts where first_name = 'd1') as d1,
       (select id from workflows where name = 'W') as w;
grant select on fx to service_role;

-- typed: a person's own typed text as sendOneOff builds it for the composer (M sends it), with p_extra on top
create function pg_temp.typed(p_body text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('channel', 'sms', 'purpose', 'transactional', 'subject', null, 'body', p_body, 'provider', 'twilio', 'request_id', gen_random_uuid(),
                            'content_class', 'status', 'user_id', '11111111-1111-1111-1111-111111111111', 'send_anyway', true, 'typed', true) || p_extra
$$;
create function pg_temp.sent(p_client bigint, p_contact bigint, p_body text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select public.message_begin(p_client, p_contact, pg_temp.typed(p_body, p_extra)) - 'first_sms' - 'message_id' - 'to'
$$;
grant execute on function pg_temp.typed(text, jsonb), pg_temp.sent(bigint, bigint, text, jsonb) to service_role;

set local role service_role;
-- ---------------------------------------------------------------- a person's own text on funding
select is(pg_temp.sent((select f from fx), (select f1 from fx), 'Got your statements, thanks'), '{"go": true}', 'a typed text to a funding contact who agreed to texts goes');
select is(pg_temp.sent((select f from fx), (select f2 from fx), 'Can you send the June statement?'), '{"go": true}',
  '... to one with no deal too (anyone who agreed to texts)');
select is((select array_agg(m.provider || ' ' || m.status || ' ' || (m.sent_by is not null)::text order by m.id) from messages m where m.contact_id in ((select f1 from fx), (select f2 from fx))),
  array['twilio sending true', 'twilio sending true'], 'each began as the person''s own Twilio text');
select is(pg_temp.sent((select f from fx), (select fn from fx), 'Got your statements, thanks'),
  '{"go": false, "decision": "block", "reason": "NO_CONSENT", "fallback": "email"}', 'without text consent it is refused (law needs their OK)');
select is(pg_temp.sent((select f from fx), (select fs from fx), 'Got your statements, thanks') ->> 'reason', 'OPTED_OUT', 'after a STOP it is refused');
select is(pg_temp.sent((select f from fx), (select fq from fx), 'Got your statements, thanks') ->> 'reason', 'QUIET_HOURS', 'at night it waits');
select is(pg_temp.sent((select f from fx), (select f1 from fx), 'Your offer is ready, call me'),
  '{"go": false, "decision": "block", "reason": "FUNDING_TEXT_OFFER", "fallback": "email", "detail": {"match": "offer"}}',
  'one that reads as an offer is refused, by email instead, naming what tripped it (fix round 2, re-review M3)');
select is((select count(*)::int from messages m where m.contact_id = (select f1 from fx)), 1, 'the refused offer began no message');
reset role;
update messaging_settings set a2p_status = 'submitted' where client_id = (select f from fx);
set local role service_role;
select is(pg_temp.sent((select f from fx), (select f2 from fx), 'Thanks!') ->> 'reason', 'A2P_NOT_APPROVED', 'not before the texting registration is approved');
reset role;
update messaging_settings set a2p_status = 'approved' where client_id = (select f from fx);
set local role service_role;
select is(pg_temp.sent((select d from fx), (select d1 from fx), 'Thanks!') ->> 'reason', 'DEMO_CLIENT', 'never from a demo client');

-- ---------------------------------------------------------------- what stays refused on funding
select is(public.message_begin((select f from fx), (select f1 from fx), pg_temp.typed('Thanks!') - 'typed') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED',
  'a person''s text that is not typed (a payment request) is refused as before');
reset role;
select is(private.send_gate((select f from fx), (select f1 from fx), 'sms', 'transactional', (select w from fx), null, 'status', false, now(), null::jsonb) ->> 'reason',
  'FUNDING_TEXT_NOT_ALLOWED', 'a workflow text is refused as before');
select is(private.send_gate((select f from fx), (select f1 from fx), 'sms', 'marketing', null, null, 'status', false, now(), '{"typed": "Hi"}'::jsonb) ->> 'reason',
  'SMS_CONTENT_CLASS', 'a marketing text is refused whatever it carries');
set local role service_role;
-- fix round 2 (re-review M5): each with the typed check's own words, so each case proves its own condition
reset role;
create function pg_temp.refused(p_extra jsonb, p_minus text default null) returns text language plpgsql as $f$
begin
  perform public.message_begin((select f from fx), (select f1 from fx), case when p_minus is null then pg_temp.typed('Hi', p_extra) else pg_temp.typed('Hi', p_extra) - p_minus end);
  return 'no error';
exception when sqlstate '22023' then
  return sqlerrm;
end
$f$;
grant execute on function pg_temp.refused(jsonb, text) to service_role;
set local role service_role;
select is(pg_temp.refused('{}', 'user_id'), 'a typed text is a person''s own transactional text, from server code only', 'typed is a person''s own');
select is(pg_temp.refused('{"ai_assist": "auto", "ai_sources": {}, "reply_to": "1"}'), 'a typed text is a person''s own transactional text, from server code only', '... never Auto-pilot''s');
select is(pg_temp.refused('{"channel": "email", "subject": "Hi"}'), 'a typed text is a person''s own transactional text, from server code only', '... a text');
select is(pg_temp.refused('{"purpose": "marketing"}'), 'a typed text is a person''s own transactional text, from server code only', '... transactional');
select is(pg_temp.refused('{"kind": "chase"}'), 'a typed text is a person''s own transactional text, from server code only', '... of no kind');
select is(pg_temp.refused('{"typed": "yes"}'), 'a typed text is a person''s own transactional text, from server code only', '... and marked true');
select is(pg_temp.refused('{"template": "status_update"}'), 'a typed text is a person''s own transactional text, from server code only', '... never with a template key');
select is(pg_temp.refused('{"system": "invoice"}'), 'a typed text is a person''s own transactional text, from server code only', '... never a system send');
select is(pg_temp.refused('{"receptionist_session": "00000000-0000-0000-0000-000000000001", "from": "+13125550100"}'),
  'a typed text is a person''s own transactional text, from server code only', '... never a receptionist''s');

-- ---------------------------------------------------------------- credit repair exactly as before
select is(pg_temp.sent((select r from fx), (select r1 from fx), 'Thanks!', '{"provider": "ghl"}'), '{"go": true}', 'a credit-repair typed text to a contact with a deal goes');
select is(pg_temp.sent((select r from fx), (select r2 from fx), 'Thanks!', '{"provider": "ghl"}') ->> 'reason', 'SMS_NOT_A_CLIENT', '... and to one with no deal does not');
reset role;

-- ---------------------------------------------------------------- the offer words, one place
select is((select array_agg(t) from unnest(array[
    '$5,000 is ready', 'about $ 500', 'You could get 50k', 'around 1.5K this week', 'a 12% fee', '12 % back', 'ten percent', 'Your OFFER is in',
    'two offers', 'You are approved', 'the approval came', 'pre-approved', 'You were preapproved', 'You qualify', 'you qualified', 'the rate',
    'rates went up', 'a factor of 1.3', 'payback in 6 months', 'the term sheet', 'Term Sheets attached', E'\uFF04\uFF15\uFF10', E'of\u200Bfer']) t
  where not private.funding_offer_words(t)), null, 'every offer word, amount and percentage is caught, fullwidth and hidden characters too');
select is((select array_agg(t) from unnest(array[
    'Got your statements, thanks', 'Can you send the June statement?', 'Call me at 3 PM', 'We need page 2 of 4', 'Thanks!', 'We operate on Fridays',
    'Your file is with the underwriter', 'Please sign the form we emailed', 'Statement 3 of 6 received', '']) t
  where private.funding_offer_words(t)), null, 'plain file talk is not');
select ok(not exists (select 1 from information_schema.routine_privileges p
                      where p.routine_schema = 'private' and p.routine_name = 'funding_offer_words' and p.grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role'))
          and obj_description('private.status_only_sms(bigint)'::regprocedure, 'pg_proc') ~ 'twilio_off'
          and obj_description('private.twilio_off(bigint)'::regprocedure, 'pg_proc') ~ 'EN962',
  'funding_offer_words: no API role; the comments name the provider rule (review M2)');

select * from finish();
rollback;
