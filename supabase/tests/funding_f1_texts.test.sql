begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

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

-- Task F1-1 (funding spec §10, §18.1, §21): a funding client's texts are status updates and appointment reminders only, from their fixed
-- templates (the key only message_begin passes, from a queued client message), with text consent; everything else goes by email.
-- Fixtures (superuser; rolled back at the end): M = owner of agency 1.
--   F (funding), R (credit repair): texts through GoHighLevel, A2P approved; A (no pack): texts through Twilio, A2P approved.
--   Contacts, each with a deal (F and R), a phone, an email and transactional SMS consent, in a zone where texts may go now:
--   F: f1, f2 (the two allowed keys), f3 (the refused ones), fn (no text consent), fs (texted STOP); R: r1; A: a1.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select a.id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies a;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/Chicago', v.p, now() - interval '1 day' from agencies a, (values ('F', 'funding'), ('R', 'credit-repair'), ('A', null)) v (n, p);
-- a place's zone where it is now between 13 and 18 o'clock: inside the texting window every day (9 to 20, Sunday from 12)
create function pg_temp.zone_at(p_from int, p_to int) returns text language sql as $$
  select z.name from pg_timezone_names z
  where z.name ~ '^(America|Europe|Asia|Africa|Australia|Pacific|Atlantic)/[A-Za-z_]+$' and extract(hour from now() at time zone z.name) between p_from and p_to
  order by z.name limit 1
$$;
set local engine.bulk = on;
insert into contacts (client_id, first_name, phone, email, timezone)
  select c.id, v.f, v.p, v.f || '@example.test', pg_temp.zone_at(13, 18) from clients c join (values
    ('F', 'f1', '+12125550201'), ('F', 'f2', '+12125550202'), ('F', 'f3', '+12125550203'), ('F', 'fn', '+12125550204'), ('F', 'fs', '+12125550205'),
    ('R', 'r1', '+12125550301'), ('A', 'a1', '+12125550401')) v (cn, f, p) on v.cn = c.name;
set local engine.bulk = off;
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select client_id, id, 'sms', 'transactional', 'granted', now() - interval '2 days' from contacts where first_name <> 'fn';
insert into messaging_settings (client_id, sms_provider, email_provider, a2p_status, a2p_provider)
  select id, v.p, 'gmail', 'approved', v.p from clients join (values ('F', 'ghl'), ('R', 'ghl'), ('A', 'twilio')) v (n, p) on v.n = clients.name;
insert into pipelines (client_id, key, name) select id, 'files', 'Files' from clients where name in ('F', 'R');
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'file' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;
insert into private.sms_suppressions (client_id, phone_sha256, source) select client_id, private.phone_hash(phone), 'stop' from contacts where first_name = 'fs';
insert into workflows (client_id, name, draft, trigger_kinds) select id, 'W', '{}', '{contact.created}' from clients where name = 'F';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'R') as r, (select id from clients where name = 'A') as a,
       (select id from contacts where first_name = 'f1') as f1, (select id from contacts where first_name = 'f2') as f2,
       (select id from contacts where first_name = 'f3') as f3, (select id from contacts where first_name = 'fn') as fn,
       (select id from contacts where first_name = 'fs') as fs, (select id from contacts where first_name = 'r1') as r1,
       (select id from contacts where first_name = 'a1') as a1, (select id from workflows where name = 'W') as w;
grant select on fx to service_role;

-- send: a transactional text (or email) as sendOneOff builds it, the engine's own (no person) unless p_extra says otherwise
create function pg_temp.send(p_channel text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('channel', p_channel, 'purpose', 'transactional', 'subject', 'An update', 'body', 'Hi, an update on your file.',
                            'provider', 'ghl', 'request_id', gen_random_uuid(), 'content_class', 'status') || p_extra
$$;
-- texted: message_begin's answer for a text to that contact, less first_sms
create function pg_temp.texted(p_client bigint, p_contact bigint, p_extra jsonb default '{}') returns jsonb language sql as $$
  select public.message_begin(p_client, p_contact, pg_temp.send('sms', p_extra)) - 'first_sms' - 'message_id' - 'to'
$$;
grant execute on function pg_temp.send(text, jsonb), pg_temp.texted(bigint, bigint, jsonb) to service_role;

set local role service_role;

-- ---------------------------------------------------------------- the two allowed keys, with consent
select is(pg_temp.texted((select f from fx), (select f1 from fx), '{"template": "status_update"}'), '{"go": true}',
  'a funding status update from its template, with text consent, goes by text');
select is(pg_temp.texted((select f from fx), (select f2 from fx), '{"template": "appointment_reminder", "content_class": "appointment"}'), '{"go": true}',
  'a funding appointment reminder from its template, with text consent, goes by text');
select is((select count(*)::int from messages m where m.contact_id in ((select f1 from fx), (select f2 from fx)) and m.channel = 'sms' and m.status = 'sending'), 2,
  'each began as a text');
-- consent and STOP still apply to them (gates 3 and 4)
select is(pg_temp.texted((select f from fx), (select fn from fx), '{"template": "status_update"}'),
  '{"go": false, "decision": "block", "reason": "NO_CONSENT", "fallback": "email"}', 'without text consent it goes by email (gate 3)');
select is(pg_temp.texted((select f from fx), (select fs from fx), '{"template": "status_update"}'),
  '{"go": false, "decision": "block", "reason": "OPTED_OUT", "fallback": "email"}', 'after a STOP it goes by email (gate 4)');

-- ---------------------------------------------------------------- everything else goes by email
select is(pg_temp.texted((select f from fx), (select f3 from fx), '{"user_id": "11111111-1111-1111-1111-111111111111"}'),
  '{"go": false, "decision": "block", "reason": "FUNDING_TEXT_NOT_ALLOWED", "fallback": "email"}',
  'a staff one-off text (class status, no template) is refused and offers email');
select is(pg_temp.texted((select f from fx), (select f3 from fx)) ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED', 'a server text with no template is refused');
select is(pg_temp.texted((select f from fx), (select f3 from fx), '{"template": "offer_ready"}') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED', 'offer_ready is never texted');
select is(pg_temp.texted((select f from fx), (select f3 from fx), '{"template": "documents_missing", "content_class": "document"}') ->> 'reason',
  'FUNDING_TEXT_NOT_ALLOWED', 'documents_missing is never texted');
select is(pg_temp.texted((select f from fx), (select f3 from fx), '{"template": "stip_requested", "content_class": "stip"}') ->> 'reason',
  'FUNDING_TEXT_NOT_ALLOWED', 'stip_requested is never texted');
select is(pg_temp.texted((select f from fx), (select f3 from fx), '{"template": "Status_Update"}') ->> 'reason', 'FUNDING_TEXT_NOT_ALLOWED',
  'the key matches exactly');
reset role;
-- a workflow step's text (engine_begin's 10 arguments: no key), the 9-argument wrapper and send_gate_preview's (no key)
select is(private.send_gate((select f from fx), (select f3 from fx), 'sms', 'transactional', (select w from fx), null, 'status', false, now(), null::jsonb) ->> 'reason',
  'FUNDING_TEXT_NOT_ALLOWED', 'a workflow "status" text (10 arguments, no key) is refused');
select is(private.send_gate((select f from fx), (select f3 from fx), 'sms', 'transactional', (select w from fx), null, 'status', false, now()) ->> 'fallback',
  'email', 'the 9-argument wrapper still resolves, and its funding text falls back to email');
select is(private.send_gate((select f from fx), (select f3 from fx), 'sms', 'transactional', null, null, 'appointment', false, now(), '{"system": true}'::jsonb) ->> 'reason',
  'FUNDING_TEXT_NOT_ALLOWED', 'a system or booking text carries no key and is refused');
select is(private.send_gate((select f from fx), (select f1 from fx), 'sms', 'transactional', null, null, 'status', false, now(), null, 'status_update') ->> 'decision',
  'send', 'the 11th argument takes the key');
set local role service_role;
select is(public.message_begin((select f from fx), (select f3 from fx), pg_temp.send('email', '{"user_id": "11111111-1111-1111-1111-111111111111"}')) ->> 'go', 'true',
  'a funding email is not touched by the text rule');

-- ---------------------------------------------------------------- credit repair and other clients exactly as before
select is(pg_temp.texted((select r from fx), (select r1 from fx), '{"user_id": "11111111-1111-1111-1111-111111111111"}'), '{"go": true}',
  'a credit-repair status text with no template still goes (its gate 2a is unchanged)');
select is(pg_temp.texted((select a from fx), (select a1 from fx), '{"user_id": "11111111-1111-1111-1111-111111111111", "provider": "twilio"}'), '{"go": true}',
  'a text of a client on no pack still goes');
select is(public.message_begin((select a from fx), (select a1 from fx), pg_temp.send('sms', '{"provider": "twilio", "template": "status_update"}')) ->> 'go', 'true',
  'a key changes nothing for a client on no pack');

-- ---------------------------------------------------------------- the key is server code's own
select throws_ok($$select public.message_begin((select f from fx), (select f3 from fx),
                   pg_temp.send('sms', '{"template": "status_update", "user_id": "11111111-1111-1111-1111-111111111111"}'))$$, '22023', null,
  'a person''s send never carries a key');
select throws_ok($$select public.message_begin((select f from fx), (select f3 from fx),
                   pg_temp.send('sms', '{"template": "status_update", "ai_assist": "auto", "ai_sources": {}, "reply_to": "1"}'))$$, '22023', null,
  'nor Auto-pilot''s');
select throws_ok($$select public.message_begin((select f from fx), (select f3 from fx), pg_temp.send('sms', '{"template": ["status_update"]}'))$$, '22023', null,
  'a key is text');
select is((select count(*)::int from messages m where m.contact_id = (select f3 from fx) and m.channel = 'sms'), 0, 'no refused funding text began');
reset role;

-- ---------------------------------------------------------------- catalog and grants
select is((select array_agg(pg_get_function_identity_arguments(p.oid) order by p.pronargs) from pg_proc p where p.proname = 'send_gate' and p.pronamespace = 'private'::regnamespace),
          array['p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint, p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamp with time zone',
                'p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint, p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamp with time zone, p_outreach jsonb, p_template text'],
          'send_gate is the 9-argument wrapper and the gate with its key last (no 10-argument overload left)');
select is((select pronargdefaults from pg_proc where oid = 'private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb, text)'::regprocedure),
  1::smallint, 'the key defaults to null, so every 10-argument caller resolves to it');
select is((select bool_or(has_function_privilege(r, p.oid, 'execute')) from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and p.proname = 'send_gate'), false, 'the gate is no API role''s');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.message_begin(bigint, bigint, jsonb)', 'execute')), array['service_role'], 'message_begin is the service role''s only');
select is((select count(*)::int from pg_proc p
           where p.oid in ('private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb, text)'::regprocedure,
                           'public.message_begin(bigint, bigint, jsonb)'::regprocedure)
             and p.proconfig @> array['search_path=""']), 2, 'both run with an empty search_path');
select is((select prosecdef from pg_proc where oid = 'public.message_begin(bigint, bigint, jsonb)'::regprocedure), true, 'message_begin is still a definer');

select * from finish();
rollback;
