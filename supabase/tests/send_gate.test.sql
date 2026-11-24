begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(124);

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

-- Messaging tables and the send gate (Task 5). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S = staff of agency 1, assigned to A   S0 = staff of agency 1, assigned to no client   O = outsider
-- Every client is in America/Chicago and back-dated one day (audit_settings skips a client made in the same transaction, EF10).
--   A: texts through Twilio, A2P approved for Twilio; a yearly closed range Dec 31 - Jan 1; workflows W (contact.created) and
--      WC (call.ended). Contacts k (Chicago; SMS for both purposes and transactional email granted), u (no zone), ak (no zone, a 907
--      number), k2 (texted STOP; deleted and re-created below), n (no consent at all), guam / pr / uk (no zone; Guam, Puerto Rico
--      and UK numbers), ca / jm / us2 (no zone; Toronto, Jamaica and Chicago numbers), np (no phone number).
--   F: pack funding, texts through GHL, A2P approved for GHL; fk (a deal) and fn (no deal).
--   R: pack credit-repair, texts through Twilio, A2P approved for Twilio; rk (a deal).
--   X: scratch client for status_only_sms, no sending rules saved; xk.
-- Every contact but n has a transactional SMS grant.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
    (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
            ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/Chicago', v.p, now() - interval '1 day'
  from agencies a, (values ('A', null), ('F', 'funding'), ('R', 'credit-repair'), ('X', null)) v (n, p);
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name, phone, timezone)
  select c.id, v.f, v.p, v.z from clients c join (values
    ('A', 'k', '+12125550123', 'America/Chicago'),
    ('A', 'u', '+12125550124', null),
    ('A', 'ak', '+19075550125', null),
    ('A', 'k2', '+12125550126', 'America/Chicago'),
    ('A', 'n', '+12125550127', 'America/Chicago'),
    ('A', 'guam', '+16715550101', null),
    ('A', 'pr', '+17875550102', null),
    ('A', 'uk', '+442079460958', null),
    ('A', 'ca', '+14165550103', null),
    ('A', 'jm', '+18765550104', null),
    ('A', 'us2', '+13125550105', null),
    ('A', 'np', null, 'America/Chicago'),
    ('F', 'fk', '+12125550201', 'America/Chicago'),
    ('F', 'fn', '+12125550202', 'America/Chicago'),
    ('R', 'rk', '+12125550301', 'America/Chicago'),
    ('X', 'xk', '+12125550401', 'America/Chicago')) v (cn, f, p, z) on v.cn = c.name;
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select client_id, id, 'sms', 'transactional', 'granted', now() - interval '2 days' from contacts where first_name <> 'n'
  union all
  select client_id, id, v.ch, v.pu, 'granted', now() - interval '2 days'
  from contacts, (values ('sms', 'marketing'), ('email', 'transactional')) v (ch, pu) where first_name = 'k';
insert into messaging_settings (client_id, sms_provider, a2p_status, a2p_provider)
  select id, v.p, 'approved', v.p from clients join (values ('A', 'twilio'), ('F', 'ghl'), ('R', 'twilio')) v (n, p) on v.n = clients.name;
insert into client_closed_days (client_id, label, starts_on, ends_on, repeats_yearly)
  select id, 'New Year', '2026-12-31', '2027-01-01', true from clients where name = 'A';
insert into workflows (client_id, name, draft, trigger_kinds)
  select c.id, v.n, '{}', v.t from clients c, (values ('W', '{contact.created}'::text[]), ('WC', '{call.ended}')) v (n, t) where c.name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name in ('F', 'R');
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'deal'
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id and k.first_name in ('fk', 'rk');
-- k2 texted STOP: the suppression is kept by phone, not by contact
insert into private.sms_suppressions (client_id, phone_sha256, source)
  select client_id, private.phone_hash(phone), 'stop' from contacts where first_name = 'k2';
-- md: an outbound email holding a document link (a 43-character token); mc: an inbound text holding a card number
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, body)
  select client_id, id, 'email', 'out', 'transactional', 'sent', 'test', 'md', 'Upload here: https://x.test/d/' || repeat('Ab3_-', 8) || 'xyz'
  from contacts where first_name = 'k'
  union all
  select client_id, id, 'sms', 'in', null, 'received', 'test', 'mc', 'my card is 4111 1111 1111 1111' from contacts where first_name = 'k';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'F') as f,
  (select id from clients where name = 'R') as r,
  (select id from clients where name = 'X') as x,
  (select id from contacts where first_name = 'k') as k,
  (select id from contacts where first_name = 'u') as u,
  (select id from contacts where first_name = 'ak') as ak,
  (select id from contacts where first_name = 'n') as n,
  (select id from contacts where first_name = 'fk') as fk,
  (select id from contacts where first_name = 'fn') as fn,
  (select id from contacts where first_name = 'rk') as rk,
  (select id from contacts where first_name = 'xk') as xk,
  (select id from workflows where name = 'W') as w,
  (select id from workflows where name = 'WC') as wc,
  (select id from messages where provider_id = 'md') as md,
  (select id from messages where provider_id = 'mc') as mc;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- helpers (superuser: private is closed to API roles)
-- gate: one message through private.send_gate. Every named helper below takes the overrides purpose, kind and send_anyway (EF27).
create function pg_temp.gate(p_client bigint, p_contact bigint, p_channel text, p_at timestamptz, purpose text default 'transactional',
                             kind text default null, send_anyway boolean default false, p_workflow bigint default null,
                             content_class text default null) returns jsonb
language sql as $$ select private.send_gate(p_client, p_contact, p_channel, purpose, p_workflow, kind, content_class, send_anyway, p_at) $$;
-- g: a text to k in workflow W (transactional, no message type); gu, ga, g2: the same for u, ak and k2; gcall: in WC (call.ended)
create function pg_temp.g(p_at timestamptz, purpose text default 'transactional', kind text default null, send_anyway boolean default false)
returns jsonb language sql
as $$ select pg_temp.gate((select a from fx), (select k from fx), 'sms', p_at, purpose, kind, send_anyway, (select w from fx)) $$;
create function pg_temp.gu(p_at timestamptz, purpose text default 'transactional', kind text default null, send_anyway boolean default false)
returns jsonb language sql
as $$ select pg_temp.gate((select a from fx), (select u from fx), 'sms', p_at, purpose, kind, send_anyway, (select w from fx)) $$;
create function pg_temp.ga(p_at timestamptz, purpose text default 'transactional', kind text default null, send_anyway boolean default false)
returns jsonb language sql
as $$ select pg_temp.gate((select a from fx), (select ak from fx), 'sms', p_at, purpose, kind, send_anyway, (select w from fx)) $$;
create function pg_temp.g2(p_at timestamptz, purpose text default 'transactional', kind text default null, send_anyway boolean default false)
returns jsonb language sql
as $$ select pg_temp.gate((select a from fx), (select id from contacts where first_name = 'k2'), 'sms', p_at, purpose, kind, send_anyway,
                          (select w from fx)) $$;
create function pg_temp.gcall(p_at timestamptz, purpose text default 'transactional', kind text default null, send_anyway boolean default false)
returns jsonb language sql
as $$ select pg_temp.gate((select a from fx), (select k from fx), 'sms', p_at, purpose, kind, send_anyway, (select wc from fx)) $$;
-- gmail: the email form for k
create function pg_temp.gmail(p_at timestamptz, purpose text default 'transactional', kind text default null, send_anyway boolean default false)
returns jsonb language sql
as $$ select pg_temp.gate((select a from fx), (select k from fx), 'email', p_at, purpose, kind, send_anyway, (select w from fx)) $$;
-- gf: a text for client F (no workflow); gfmail its email form; gr: a status text to rk of client R
create function pg_temp.gf(contact bigint, p_at timestamptz, purpose text default 'transactional', content_class text default null,
                           kind text default null, send_anyway boolean default false) returns jsonb language sql
as $$ select pg_temp.gate((select f from fx), contact, 'sms', p_at, purpose, kind, send_anyway, null, content_class) $$;
create function pg_temp.gfmail(contact bigint, p_at timestamptz, purpose text default 'transactional', kind text default null,
                               send_anyway boolean default false) returns jsonb language sql
as $$ select pg_temp.gate((select f from fx), contact, 'email', p_at, purpose, kind, send_anyway) $$;
create function pg_temp.gr(p_at timestamptz, purpose text default 'transactional', kind text default null, send_anyway boolean default false)
returns jsonb language sql
as $$ select pg_temp.gate((select r from fx), (select rk from fx), 'sms', p_at, purpose, kind, send_anyway, null, 'status') $$;
-- status_only_for_pack: makes a scratch client on a pack, like X, and asks private.status_only_sms about it (one client per pack: a
-- client on the funding or credit repair pack can never leave it, CR035)
create function pg_temp.status_only_for_pack(p_key text) returns boolean language plpgsql as $$
declare
  v_id bigint;
begin
  insert into public.clients (agency_id, name, timezone, pack_key)
    select c.agency_id, 'X ' || p_key, c.timezone, p_key from public.clients c where c.id = (select x from fx)
    returning id into v_id;
  return private.status_only_sms(v_id);
end $$;

-- ---------------------------------------------------------------- the quiet window
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'decision', 'send', 'a Wednesday 10:00 in Chicago sends');
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'first_sms', 'true', 'first_sms is true while the contact has had no text');
select is(pg_temp.g('2026-10-15 01:00Z') ->> 'until', '2026-10-15 14:00:00+00', '20:00 Chicago is closed and holds to 09:00 next day');
select is(pg_temp.g('2026-10-14 13:59Z') ->> 'reason', 'QUIET_HOURS', '08:59 Chicago is closed');
select is(pg_temp.g('2026-03-08 12:00Z') ->> 'until', '2026-03-08 17:00:00+00', 'Sunday opens at 12:00 (spring-forward day, 12:00 CDT)');
select is(pg_temp.g('2026-11-01 13:30Z') ->> 'until', '2026-11-01 18:00:00+00', 'Sunday after fall-back opens at 12:00 CST');
select is(pg_temp.g('2026-10-18 16:59Z') ->> 'until', '2026-10-18 17:00:00+00', 'Sunday 11:59 holds to 12:00');
select is(pg_temp.g('2026-03-09 13:30Z') ->> 'until', '2026-03-09 14:00:00+00', 'the spring-forward Monday opens at 09:00 local');
select is(pg_temp.gu('2026-10-14 15:59Z') ->> 'until', '2026-10-14 16:00:00+00', 'unknown zone opens only at 12:00 ET');
select is(pg_temp.gu('2026-10-18 18:00Z') ->> 'until', '2026-10-18 19:00:00+00', 'unknown zone on Sunday opens at 15:00 ET');
select is(pg_temp.ga('2026-10-14 18:00Z') ->> 'reason', 'ZONE_NEEDED', 'an unknown 907 number holds with ZONE_NEEDED');
select is(pg_temp.ga('2026-10-14 18:00Z') - 'first_sms', '{"decision": "hold", "reason": "ZONE_NEEDED", "until": "2026-10-15 18:00:00+00", "fallback": "task"}',
  'it holds 24 hours and asks for a task to set the zone');
select is(pg_temp.gate((select a from fx), (select id from contacts where first_name = 'guam'), 'sms', '2026-10-14 18:00Z') ->> 'reason', 'ZONE_NEEDED',
  'an unknown zone with a Guam number holds for a zone (EN30)');
select is(pg_temp.gate((select a from fx), (select id from contacts where first_name = 'pr'), 'sms', '2026-10-14 18:00Z') ->> 'reason', 'ZONE_NEEDED',
  'an unknown zone with a Puerto Rico number holds for a zone (EN30)');
select is(pg_temp.gate((select a from fx), (select id from contacts where first_name = 'uk'), 'sms', '2026-10-14 18:00Z') ->> 'reason', 'ZONE_NEEDED',
  'an unknown zone with a number outside +1 holds for a zone (EN30)');
select is(pg_temp.gate((select a from fx), (select id from contacts where first_name = 'ca'), 'sms', '2026-10-14 18:00Z') ->> 'reason', 'ZONE_NEEDED',
  'an unknown zone with a Canadian number holds for a zone (EN33)');
select is(pg_temp.gate((select a from fx), (select id from contacts where first_name = 'jm'), 'sms', '2026-10-14 18:00Z') ->> 'reason', 'ZONE_NEEDED',
  'an unknown zone with a Jamaican number holds for a zone (EN33)');
select is(pg_temp.gate((select a from fx), (select id from contacts where first_name = 'us2'), 'sms', '2026-10-14 15:59Z') ->> 'until', '2026-10-14 16:00:00+00',
  'an unknown zone with a US mainland number still gets the shared window');
select is(pg_temp.gate((select a from fx), (select id from contacts where first_name = 'np'), 'sms', '2026-10-14 15:00Z') - 'first_sms',
  '{"decision": "block", "reason": "NO_PHONE", "fallback": "email"}', 'a text to a contact with no phone number blocks and offers email');

-- ---------------------------------------------------------------- consent
-- consent history: granted (older), revoked (newer)
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select a, k, 'sms', 'transactional', 'revoked', now() - interval '1 day' from fx;
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'reason', 'OPTED_OUT', 'latest consent wins: a revoke after a grant blocks');
select is(pg_temp.g('2026-10-14 15:00Z') - 'first_sms', '{"decision": "block", "reason": "OPTED_OUT", "fallback": "email"}',
  'a text to someone who opted out offers email, never a task');
-- a grant captured at the same moment, written after the revoke
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select a, k, 'sms', 'transactional', 'granted', now() - interval '1 day' from fx;
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'decision', 'send', 'on the same capture time the higher id wins (consentsInForce)');
select is(pg_temp.gate((select a from fx), (select n from fx), 'sms', '2026-10-14 15:00Z') - 'first_sms',
  '{"decision": "block", "reason": "NO_CONSENT", "fallback": "email"}', 'a text without consent offers email');

-- ---------------------------------------------------------------- suppression
-- delete contact k2, re-create it with the same phone and a fresh grant; suppression from a STOP exists
delete from contacts where first_name = 'k2';
insert into contacts (client_id, first_name, phone, timezone) select a, 'k2', '+12125550126', 'America/Chicago' from fx;
insert into consents (client_id, contact_id, channel, purpose, status) select client_id, id, 'sms', 'transactional', 'granted' from contacts where first_name = 'k2';
select is(pg_temp.g2('2026-10-14 15:00Z') ->> 'reason', 'OPTED_OUT', 'suppression survives a contact delete');
update private.sms_suppressions set lifted_at = now();
select is(pg_temp.g2('2026-10-14 15:00Z') ->> 'decision', 'send', 'a lifted suppression (a later START, Task 28) no longer blocks (EF36)');
insert into private.sms_suppressions (client_id, phone_sha256, source) select f, private.phone_hash('+12125550123'), 'stop' from fx;
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'decision', 'send', 'a STOP to one client does not stop another client''s texts');

-- ---------------------------------------------------------------- A2P
-- messaging a2p_status = 'submitted'
update messaging_settings set a2p_status = 'submitted' where client_id = (select a from fx);
select is(pg_temp.g('2026-10-14 15:00Z') - 'first_sms', '{"decision": "block", "reason": "A2P_NOT_APPROVED", "fallback": "email"}', 'A2P not approved blocks SMS and offers email');
select is(pg_temp.gmail('2026-10-14 15:00Z', 'transactional') ->> 'decision', 'send', 'transactional email needs only "not revoked"');
select is(pg_temp.gmail('2026-10-14 15:00Z', 'marketing') ->> 'reason', 'NO_CONSENT', 'marketing email needs a grant');
select is(pg_temp.gmail('2026-10-14 15:00Z', 'marketing') ->> 'fallback', 'task', 'an email without consent becomes a task');
-- messaging a2p_status 'approved', a2p_provider 'ghl', sms_provider 'twilio'
update messaging_settings set a2p_status = 'approved', a2p_provider = 'ghl' where client_id = (select a from fx);
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'reason', 'A2P_NOT_APPROVED', 'A2P approved for GHL does not open texts through Twilio');
update messaging_settings set a2p_provider = 'twilio' where client_id = (select a from fx);
select is(pg_temp.gate((select x from fx), (select xk from fx), 'sms', '2026-10-14 15:00Z') ->> 'reason', 'A2P_NOT_APPROVED',
  'a client with no sending rules saved cannot text yet');

-- ---------------------------------------------------------------- status-only clients (gate 2a)
-- Task F1-1: a funding text goes only from its template, by its key (funding_f1_texts.test.sql has the rule)
select is(private.send_gate((select f from fx), (select fk from fx), 'sms', 'transactional', null, null, 'status', false, '2026-10-14 15:00Z', null, 'status_update') ->> 'decision', 'send',
  'a funding status text from its template through GHL to a contact with a deal sends');
select is(pg_temp.gf((select fk from fx), '2026-10-14 15:00Z', 'marketing', 'status') ->> 'reason', 'SMS_CONTENT_CLASS', 'a funding marketing text is blocked');
select is(pg_temp.gf((select fk from fx), '2026-10-14 15:00Z', 'transactional', null) ->> 'reason', 'SMS_CONTENT_CLASS', 'a funding text with no message type is blocked');
select is(pg_temp.gf((select fn from fx), '2026-10-14 15:00Z', 'transactional', 'status') ->> 'reason', 'SMS_NOT_A_CLIENT', 'a funding text to a contact with no deal is blocked');
select is(pg_temp.gr('2026-10-14 15:00Z') - 'first_sms', '{"decision": "block", "reason": "SMS_PROVIDER_NOT_ALLOWED", "fallback": "email"}', 'a credit-repair client''s text through Twilio is blocked and offers email');
select is(pg_temp.gfmail((select fn from fx), '2026-10-14 15:00Z', 'transactional') ->> 'decision', 'send', 'email to a funding contact is not touched by the text rule');
select is((select array_agg(k order by k) from unnest(array['funding','credit-repair','hvac','law-firm']) k where pg_temp.status_only_for_pack(k)), array['credit-repair','funding'], 'exactly the funding and credit-repair packs are status-only');

-- ---------------------------------------------------------------- email opt-out
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select a, k, 'email', 'transactional', 'revoked', now() - interval '12 hours' from fx;
select is(pg_temp.gmail('2026-10-14 15:00Z', 'transactional') - 'first_sms', '{"decision": "block", "reason": "OPTED_OUT", "fallback": "none"}',
  'an email to someone who opted out of email is blocked with no task');
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select a, k, 'email', 'transactional', 'granted', now() - interval '6 hours' from fx;

-- ---------------------------------------------------------------- holds
update messaging_settings set holds = jsonb_build_object('all', false, 'workflows', jsonb_build_array((select w from fx))) where client_id = (select a from fx);
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'reason', 'COUNSEL_HOLD', 'a held workflow blocks into a task');
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'fallback', 'task', 'the hold names a task as the fallback');
update messaging_settings set holds = '{"all": true, "workflows": []}' where client_id = (select a from fx);
select is(pg_temp.gmail('2026-10-14 15:00Z') ->> 'reason', 'COUNSEL_HOLD', 'a hold on the whole client holds email too');
select throws_ok($$update messaging_settings set holds = '{"all": "yes", "workflows": []}'$$, '23514', null, 'a malformed hold is refused');
update messaging_settings set holds = '{"all": false, "workflows": []}' where client_id = (select a from fx);
select is(pg_temp.gcall('2026-10-14 15:00Z') ->> 'reason', 'TEXT_BACK_BLOCKED', 'no text in a workflow triggered by a call');

-- ---------------------------------------------------------------- closed days: Dec 31–Jan 1 yearly
select is(pg_temp.g('2027-12-31 18:00Z') ->> 'until', '2028-01-02 06:00:00+00', 'a yearly closed range across New Year holds every message to Jan 2 local midnight');
select is(pg_temp.g('2028-01-01 18:00Z') ->> 'until', '2028-01-02 06:00:00+00', 'Jan 1 is in the same range (the occurrence that started last year)');
select is(pg_temp.gmail('2027-12-31 18:00Z', 'transactional') ->> 'reason', 'CLOSED_DAY', 'closed days hold email too');
select is(pg_temp.g('2027-12-31 18:00Z', send_anyway => true) ->> 'decision', 'send', 'send_anyway passes a closed day');
select is(pg_temp.g('2028-01-01 03:00Z', send_anyway => true) ->> 'reason', 'QUIET_HOURS', 'send_anyway passes a closed day but not the quiet window');
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Inventory', '2028-01-02', '2028-01-03' from fx;
select is(pg_temp.g('2027-12-31 18:00Z') ->> 'until', '2028-01-04 06:00:00+00', 'an adjacent closed range carries the hold on');
delete from client_closed_days where label = 'Inventory';
set local role service_role;
select is(engine_closed_until((select a from fx), '2027-12-31 18:00Z'), '2028-01-02 06:00:00+00'::timestamptz,
  'the engine reads the closed-day pause through its wrapper');
reset role;

-- ---------------------------------------------------------------- caps (marketing SMS at -23h, -10h, -1h)
insert into messages (client_id, contact_id, channel, direction, purpose, status, created_at)
  select a, k, 'sms', 'out', 'marketing', 'sent', '2026-10-14 15:00Z'::timestamptz - h * interval '1 hour' from fx, unnest(array[23, 10, 1]) h;
select is(pg_temp.g('2026-10-14 15:00Z', purpose => 'marketing') ->> 'reason', 'CAP_MARKETING', 'the 4th marketing SMS in 24 h holds');
select is(pg_temp.g('2026-10-14 15:00Z', purpose => 'marketing') ->> 'until', '2026-10-14 16:00:00+00', 'until the oldest leaves the window');
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, created_at)
  select a, k, 'sms', 'out', 'transactional', 'delivered', 'test', 'cap' || h, '2026-10-14 15:00Z'::timestamptz - h * interval '1 hour'
  from fx, unnest(array[3, 2]) h;
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'reason', 'CAP_SMS', 'the 6th SMS of any kind holds');
-- the two texts failed (they do not count), and an invoice chase went out by email 2 hours ago
update messages set status = 'failed' where provider_id in ('cap3', 'cap2');
insert into messages (client_id, contact_id, channel, direction, purpose, kind, status, created_at)
  select a, k, 'email', 'out', 'transactional', 'chase', 'sent', '2026-10-14 13:00Z' from fx;
select is(pg_temp.g('2026-10-14 15:00Z', kind => 'chase') ->> 'reason', 'CAP_CHASE', 'one chase message per day');
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'first_sms', 'false', 'first_sms turns false after one SMS');
-- the -1 h marketing text failed; another run committed one 1 s after this send's transaction began (the engine's p_at is now())
update messages set status = 'failed' where purpose = 'marketing' and created_at = '2026-10-14 14:00Z';
insert into messages (client_id, contact_id, channel, direction, purpose, status, created_at)
  select a, k, 'sms', 'out', 'marketing', 'sending', '2026-10-14 15:00:01Z' from fx;
select is(pg_temp.g('2026-10-14 15:00Z', purpose => 'marketing') ->> 'reason', 'CAP_MARKETING', 'a counted message with created_at = p_at + 1 s still holds');

-- ---------------------------------------------------------------- fail closed
-- clients.timezone = 'Mars/Base': a row from before the client zone check, which the closed-day clock cannot read (a contact's unknown
-- zone no longer fails: it counts as unknown, below)
alter table clients disable trigger clients_timezone_check;
update clients set timezone = 'Mars/Base' where id = (select a from fx);
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'reason', 'GATE_ERROR', 'a gate that cannot be evaluated holds (fail closed)');
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'until', '2026-10-14 15:15:00+00', 'for 15 minutes');
update clients set timezone = 'America/Chicago' where id = (select a from fx);
alter table clients enable trigger clients_timezone_check;
select is(pg_temp.g('2026-10-14 15:00Z', purpose => 'internal') ->> 'reason', 'GATE_ERROR', 'a message the gate does not take (purpose internal) holds too');
-- a contact's zone is a zone name (m1): an abbreviation or an offset has no daylight saving
select throws_ok($$update contacts set timezone = 'PST' where first_name = 'k'$$, '23514', null, 'a contact''s time zone is a zone name, not an abbreviation');
select throws_ok($$update contacts set timezone = 'UTC+5' where first_name = 'k'$$, '23514', null, 'nor an offset');
-- a contact row from before that check
alter table contacts disable trigger contacts_timezone_check;
update contacts set timezone = 'UTC+5' where id = (select k from fx);
alter table contacts enable trigger contacts_timezone_check;
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'until', '2026-10-14 16:00:00+00', 'a zone that is not a zone name counts as unknown (opens at 12:00 ET)');
update contacts set timezone = 'America/Chicago' where id = (select k from fx);
-- a zone name is Area/Location (cleanup round 2): abbreviations, UTC, GMT, Zulu and Etc/ zones have no daylight saving
select is(array(select z from unnest(array['EST', 'UTC', 'Etc/GMT+5', 'GMT', 'Zulu', 'Mars/Base']) z where private.is_zone_name(z)), '{}'::text[],
  'EST, UTC, Etc/GMT+5, GMT, Zulu and an unknown Mars/Base are not zone names');
select is(array(select z from unnest(array['America/Chicago', 'America/Argentina/Buenos_Aires', 'Pacific/Kiritimati']) z where private.is_zone_name(z)),
  array['America/Chicago', 'America/Argentina/Buenos_Aires', 'Pacific/Kiritimati'], 'Area/Location names are, with one slash or two');
select is(array(select z from unnest(array['Pst/8', 'Xyz/-14', 'Abc/5', 'GMT/0']) z where private.is_zone_name(z)), '{}'::text[],
  'made-up Area/Location names that PostgreSQL would read as fixed offsets are not zone names');
select is((select count(*) from pg_timezone_names where name ~ '/' and name !~ '^(Etc|posix|right)/' and not private.is_zone_name(name)), 0::bigint,
  'every real Area/Location name is one');
alter table contacts disable trigger contacts_timezone_check;
update contacts set timezone = 'EST' where id = (select k from fx);
alter table contacts enable trigger contacts_timezone_check;
select is(pg_temp.g('2026-10-15 00:30Z') ->> 'reason', 'QUIET_HOURS', 'EST on a New York number counts as unknown: 20:30 New York summer time is closed');
update contacts set timezone = 'America/Chicago' where id = (select k from fx);
create function pg_temp.quiet_ms() returns numeric language plpgsql as $$
declare
  v_start timestamptz := clock_timestamp();
  v_s public.messaging_settings;
begin
  select * into v_s from public.messaging_settings m where m.client_id = (select a from fx);
  for i in 1 .. 50 loop
    perform private.quiet_until('America/Chicago', '+12125550123', '2026-10-14 15:00Z'::timestamptz + i * interval '1 minute', v_s);
  end loop;
  return extract(epoch from clock_timestamp() - v_start) * 1000;
end $$;
select cmp_ok(pg_temp.quiet_ms(), '<', 250::numeric, '50 quiet-window checks with a known zone take under 250 ms');

-- ---------------------------------------------------------------- owner M (aal2): the sending rules
-- owner narrows to 10:00; widening fails the check
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$update messaging_settings set quiet_start = '10:00' where client_id = (select a from fx)$$, 'an owner narrows the quiet window');
select lives_ok($$update contacts set timezone = 'America/Argentina/Buenos_Aires' where first_name = 'us2'$$, 'a member sets a contact''s zone (the check runs for members)');
select throws_ok($$update contacts set timezone = 'EST' where first_name = 'us2'$$, '23514', null, 'a member cannot set an abbreviation as a contact''s zone');
reset role;
select is(pg_temp.g('2026-10-14 14:30Z') ->> 'reason', 'QUIET_HOURS', 'an owner''s narrower window is honoured');
set local role authenticated;
select throws_ok($$update messaging_settings set quiet_start = '08:00'$$, '23514', null, 'an owner cannot widen the window');
select throws_ok($$update messaging_settings set a2p_status = 'approved'$$, '42501', null, 'nobody sets the A2P status through the API');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, status) select a, k, 'sms', 'out', 'sent' from fx$$, '42501', null,
  'members do not write messages');
reset role;
select is((select action from audit_log order by id desc limit 1), 'settings.messaging_settings.update', 'an admin''s change to the quiet window is audited');   -- superuser read (client A back-dated, EF10)
update messaging_settings set quiet_start = '18:30', sunday_start = '18:30' where client_id = (select a from fx);
select is(pg_temp.gu('2026-10-14 23:00Z') ->> 'reason', 'ZONE_NEEDED', 'a window too narrow to overlap across the continent holds an unknown zone for a zone');
update messaging_settings set quiet_start = '10:00', sunday_start = '12:00' where client_id = (select a from fx);

-- ---------------------------------------------------------------- S, aal2 / O, aal2
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is_empty($$update messaging_settings set sms_per_day = 1 returning client_id$$, 'staff cannot change the sending rules');
select is((send_gate_preview((select a from fx), (select k from fx), 'sms', 'transactional', null, null)) ? 'decision', true, 'staff can preview the gate for their client');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select send_gate_preview((select a from fx), (select k from fx), 'sms', 'transactional', null, null)$$, '42501', null, 'not without MFA');
reset role;
set local request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","session_id":"77777777-7777-7777-7777-777777777777","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select send_gate_preview((select a from fx), (select k from fx), 'sms', 'transactional', null, null)$$, '42501', null,
  'staff of the agency not assigned to the client cannot preview');
reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select send_gate_preview((select a from fx), (select k from fx), 'sms', 'transactional', null, null)$$, '42501', null, 'an outsider cannot');
reset role;

-- ---------------------------------------------------------------- consents are append-only for members (EN31)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$update consents set status = 'granted' where status = 'revoked'$$, '42501', null, 'a member cannot turn a revoke into a grant');
select throws_ok($$delete from consents where status = 'revoked'$$, '42501', null, 'a member cannot delete a revoke');
select throws_ok($$insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
                   select a, k, 'sms', 'transactional', 'granted', now() + interval '1 day' from fx$$, '23514', null,
  'a member cannot date a grant in the future');
select lives_ok($$insert into consents (client_id, contact_id, channel, purpose, status) select a, k, 'sms', 'transactional', 'revoked' from fx$$,
  'a member records a revoke');
select isnt_empty($$delete from contacts where first_name = 'pr' returning id$$, 'a member still deletes a contact (its consents go with it)');
reset role;
select is(pg_temp.g('2026-10-14 15:00Z') ->> 'reason', 'OPTED_OUT', 'the gate blocks after the revoke');

-- ---------------------------------------------------------------- redaction (EN4, EN14)
select is((select body from messages where id = (select md from fx)), 'Upload here: [document link]', 'a stored body never keeps a /d/ token');
select is((select body from messages where id = (select mc from fx)), 'my card is [number removed]', 'an inbound text with a card number is stored masked');
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body)
  select a, k, 'email', 'out', 'transactional', 'sent', 'test', 'mp', 'Your proposal: https://x.test/p/' || repeat('Zz9-_', 8) || 'abc',
         'SSN 123-45-6789 on file, and ssn:123456789' from fx
  union all
  select a, k, 'sms', 'in', null, 'received', 'test', 'mi', null, E'here it is https://x.test/d/' || repeat('Ab3_-', 8) || E'xyz\nexp 12/27 card 5555 5555 5555 4444' from fx
  union all
  select a, k, 'email', 'out', 'transactional', 'sent', 'test', 'mu', 'Invoice 2026-000123',
         E'Hi Ann,\n  call (312) 555-1234 or +1 312 555 9876 — https://x.test/d/short, $1,234.56 on 10/09/2026.  \n' from fx;
select is((select subject || ' | ' || body from messages where provider_id = 'mp'),
  'Your proposal: [proposal link] | SSN [number removed] on file, and ssn:[number removed]', 'an outbound message keeps no proposal token and no SSN');
select is((select body from messages where provider_id = 'mi'), E'here it is [document link]\nexp 12/27 card [number removed]',
  'an inbound text keeps no document token and no card number');
select is((select subject || body from messages where provider_id = 'mu'),
  E'Invoice 2026-000123Hi Ann,\n  call (312) 555-1234 or +1 312 555 9876 — https://x.test/d/short, $1,234.56 on 10/09/2026.  \n',
  'a message with no token and no sensitive number is stored byte for byte');
update messages set body = 'card 5555-5555-5555-4444' where id = (select md from fx);
select is((select body from messages where id = (select md from fx)), 'card [number removed]', 'an edited body is redacted again');
set local role service_role;
select lives_ok($$insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, body)
                  select a, k, 'sms', 'out', 'transactional', 'sending', 'test', 'ms', 'SSN 078-05-1120' from fx$$, 'the engine writes a message');
reset role;
select is((select body from messages where provider_id = 'ms'), 'SSN [number removed]', 'the engine''s message is masked too (the trigger is a definer)');
create function pg_temp.redact_ms(p_text text) returns numeric language plpgsql as $$
declare
  v_start timestamptz := clock_timestamp();
begin
  perform private.redact_text(p_text);
  return extract(epoch from clock_timestamp() - v_start) * 1000;
end $$;
select cmp_ok(pg_temp.redact_ms(repeat('pay 4111 1111 1111 1111 ok, ssn 123-45-6789; ', 2000)), '<', 1000::numeric,
  'a 94 KB body holding 4,000 numbers is masked in under a second');
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, body)
  select a, k, 'sms', 'in', null, 'received', 'test', 'ml', 'see x.test/d/' || repeat('Ab3_-', 8) || 'xyz or https://login.test/?next=https%3A%2F%2Fx.test%2Fd%2F'
         || repeat('Ab3_-', 8) || 'xyz and %2Fp%2F' || repeat('Zz9-_', 8) || 'abc' from fx;
select is((select body from messages where provider_id = 'ml'), 'see [document link] or https://login.test/[document link] and [proposal link]',
  'a link with no scheme, or with its slashes encoded, keeps no token');
select cmp_ok(pg_temp.redact_ms(repeat('a', 50000) || repeat('x.test%2Fd%2F' || repeat('A', 42) || ' https://x.test/d/' || repeat('B', 42) || ' ', 1000)),
  '<', 1000::numeric, 'a long body full of near-miss links is read in under a second');
select is(private.mask_sensitive('SSN 123-45-6789, call +4111 1111 1111 1111'), 'SSN [number removed], call +4111 1111 1111 1111',
  'digits after a "+" are a phone number, as in the import check');
-- Task 92-3 (C120): a slash encoded twice (%252F) or more keeps no token either; redact_json's quick test also names /u/ and /r/ links.
select is(private.redact_text('a x.test%252Fd%252F' || repeat('A', 43) || ' b login.test/?next=https%253A%252F%252Fx.test%25252Fp%25252F' || repeat('B', 43)
                              || ' c x.test%252Fu%252FeyJjIjoxfQ.' || repeat('C', 43) || ' d %252Fd%252Fshort'),
  'a [document link] b login.test/[proposal link] c [unsubscribe link] d %252Fd%252Fshort', 'a link encoded twice or more keeps no token (C120)');
select is(private.redact_json(jsonb_build_object('s', 'x.test%252Fs%252F' || repeat('S', 43), 'n', 3)), '{"n": 3, "s": "[signing link]"}'::jsonb,
  'a JSON value with a twice-encoded link keeps no token');
select is(private.redact_json(jsonb_build_object('u', 'https://x.test/u/eyJjIjoxfQ.' || repeat('U', 43), 'r', 'x.test/r/eyJjIjoxfQ.' || repeat('R', 43))),
  '{"r": "[review link]", "u": "[unsubscribe link]"}'::jsonb, 'a JSON value holding only an unsubscribe or a review link keeps no token');
-- Ruling EN233 (fix round 1): the pay link (/pay/<body>.<tag>, Task 41) is masked like the invoice and estimate links.
select is(private.redact_text('a https://x.test/pay/TjEy.' || repeat('P', 43) || ' b x.test/pay/TjEy.' || repeat('Q', 43) || ' c x.test%2Fpay%2FTjEy.' || repeat('R', 43)
                              || ' d login.test/?next=https%253A%252F%252Fx.test%252Fpay%252FTjEy.' || repeat('S', 43) || ' e x.test/pay/short.tag'),
  'a [payment link] b [payment link] c [payment link] d login.test/[payment link] e x.test/pay/short.tag', 'a pay link keeps no token (EN233)');
select is(private.redact_json(jsonb_build_object('p', 'x.test/pay/TjEy.' || repeat('P', 43))), '{"p": "[payment link]"}'::jsonb,
  'a JSON value holding only a pay link keeps no token');
-- Task 92-12 (C127, fix round 1 M3): each kind's scheme pattern is capped at 255 characters, as in the TypeScript twin. A host of 255 is one
-- scheme link; a host of 256 leaves its start ("https://hhh") to the bare pattern. Any one pattern without its cap would take all 256.
select is((select array_agg(private.redact_text('https://' || repeat('h', w.n) || '/' || v.k || '/' || v.t) order by v.k collate "C", w.n)
           from (values ('d', repeat('T', 43)), ('p', repeat('T', 43)), ('s', repeat('T', 43)), ('i', repeat('T', 43)), ('e', repeat('T', 43)),
                        ('u', 'eyJjIjoxfQ.' || repeat('T', 43)), ('r', 'eyJjIjoxfQ.' || repeat('T', 43)), ('pay', 'TjEy.' || repeat('T', 43))) v (k, t)
           cross join (values (255), (256)) w (n)),
  array['[document link]', 'https://hhh[document link]', '[estimate link]', 'https://hhh[estimate link]', '[invoice link]', 'https://hhh[invoice link]',
        '[proposal link]', 'https://hhh[proposal link]', '[payment link]', 'https://hhh[payment link]', '[review link]', 'https://hhh[review link]',
        '[signing link]', 'https://hhh[signing link]', '[unsubscribe link]', 'https://hhh[unsubscribe link]'],
  'each kind''s scheme link is capped at 255 characters before its marker (C127)');

-- ---------------------------------------------------------------- connection secrets (service role only)
select ok(not has_function_privilege('authenticated', 'public.connection_secret_read(bigint, text)', 'execute'), 'secrets are read by the service role only');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.connection_secret_store(bigint, text, text)', 'public.connection_secret_read(bigint, text)',
                             'public.engine_closed_until(bigint, timestamptz)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true, false, false, true], 'the secret functions and the closed-day wrapper are for the service role only');
set local role service_role;
select isnt(connection_secret_store((select a from fx), 'conn_twilio_' || (select a from fx), 'tok-1'), null, 'the engine stores a connection secret');
select is(connection_secret_read((select a from fx), 'conn_twilio_' || (select a from fx)), 'tok-1', 'and reads it back');
select throws_ok($$select connection_secret_read((select a from fx), 'conn_twilio_' || (select f from fx))$$, '22023', null,
  'a secret named for another client is refused');
select throws_ok($$select connection_secret_read((select a from fx), 'ghl_token_' || (select a from fx))$$, '22023', null,
  'no other Vault secret is read through it');
select throws_ok($$select connection_secret_store((select a from fx), 'conn_hook_1', 'x')$$, '22023', null,
  'a webhook secret needs an endpoint of the client (Task 11)');
insert into connections (client_id, provider, status, vault_secret_name) select a, 'twilio', 'connected', 'conn_twilio_' || a from fx;
delete from connections where provider = 'twilio';
reset role;
select is((select count(*) from vault.secrets where name like 'conn\_%'), 0::bigint, 'deleting a connection deletes its secret');
select throws_ok($$insert into connections (client_id, provider, vault_secret_name) select a, 'google', 'conn_google_' || f from fx$$, '23514', null,
  'a connection names only its own client''s secret');
set local role service_role;
select isnt(connection_secret_store((select a from fx), 'conn_twilio_' || (select a from fx), 'tok-2'), null, 'the engine stores a second secret');
insert into connections (client_id, provider, status, vault_secret_name) select a, 'twilio', 'connected', 'conn_twilio_' || a from fx;
update connections set vault_secret_name = null, status = 'pending' where provider = 'twilio';
reset role;
select is((select count(*) from vault.secrets where name like 'conn\_%'), 0::bigint, 'clearing a connection''s secret name deletes the secret');
set local role service_role;
select isnt(connection_secret_store((select a from fx), 'conn_twilio_' || (select a from fx), 'tok-3'), null, 'and a third, the row not naming it yet');
delete from connections where provider = 'twilio';
reset role;
select is((select count(*) from vault.secrets where name like 'conn\_%'), 0::bigint, 'deleting a connection deletes its secret even when the row does not name it');

-- ---------------------------------------------------------------- functions and triggers
select is((select array_agg(has_function_privilege(r, p.oid, 'execute'))
           from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace
             and p.proname in ('send_gate', 'sms_open_at', 'quiet_until', 'closed_until', 'status_only_sms', 'phone_hash', 'redact_text',
                               'mask_sensitive', 'regexp_tokens', 'gate_result', 'redact_message', 'delete_connection_secret', 'connection_secret_name_check',
                               'consents_captured_at_check', 'check_contact_timezone', 'zone_needed', 'is_zone_name')),
  array_fill(false, array[54]), 'the gate (Task R6c-3: two signatures), its helpers and the trigger functions are executable by no API role');
select is((select count(*) from pg_proc p
           where p.pronamespace = 'private'::regnamespace and p.proname in ('redact_message', 'delete_connection_secret', 'check_contact_timezone')
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']),
  3::bigint, 'the trigger functions are postgres-owned security definers with an empty search_path');
select is((select array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'), p.prosecdef,
                        p.proconfig @> array['search_path=""']]
           from pg_proc p where p.oid = 'public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text)'::regprocedure),
  array[false, true, true, true], 'send_gate_preview is a member definer with an empty search_path');

select * from finish();
rollback;
