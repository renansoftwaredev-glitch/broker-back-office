begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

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

-- Missed-call text-back (engine Task 93, EN179; Task 83 Step 4): gate 1 lets through only a transactional text in a workflow whose
-- triggers are all "Missed call"; every other gate still applies (owner's pause, DND, funding text rules, STOP, quiet hours, caps), and
-- send_anyway still skips only the closed-day hold. call_record records the caller's transactional SMS consent (source missed_call) once
-- per missed call, never for a caller whose latest SMS consent is revoked or whose number texted STOP.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- A (texts through Twilio, A2P approved) with contacts k (Ann) and j (Jo, who texted STOP); F a funding (status-only) client with contact kf.
-- Workflows of A: TB {call.missed}, TE {call.ended}, TM {call.missed, contact.created}; of F: FB {call.missed}.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.c, v.p, now() - interval '1 day' from agencies a, (values ('A', null), ('F', 'funding')) v (c, p);
insert into contacts (client_id, first_name, phone, timezone)
  select c.id, v.f, v.p, 'America/Chicago' from clients c
  join (values ('A', 'Ann', '+13125550111'), ('A', 'Jo', '+13125550112'), ('F', 'Fay', '+13125550113')) v (cn, f, p) on v.cn = c.name;
insert into messaging_settings (client_id, sms_provider, a2p_status, a2p_provider) select id, 'twilio', 'approved', 'twilio' from clients;
insert into workflows (client_id, name, draft, trigger_kinds)
  select c.id, v.n, '{}', v.t from clients c
  join (values ('A', 'TB', '{call.missed}'::text[]), ('A', 'TE', '{call.ended}'), ('A', 'TM', '{call.missed,contact.created}'), ('F', 'FB', '{call.missed}')) v (cn, n, t)
    on v.cn = c.name;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f,
       (select id from contacts where first_name = 'Ann') as k, (select id from contacts where first_name = 'Jo') as j,
       (select id from contacts where first_name = 'Fay') as kf;
grant select on fx to service_role;

-- a missed call (answered false) from contact p_contact of client p_client, as the voice route records it
create function pg_temp.missed(p_client bigint, p_contact bigint, p_sid text, p_answered boolean default false) returns bigint language sql as $$
  select public.call_record(p_client, jsonb_build_object('provider', 'twilio', 'provider_call_id', p_sid, 'direction', 'in', 'contact_id', p_contact,
                                                         'answered', p_answered));
$$;
grant execute on function pg_temp.missed(bigint, bigint, text, boolean) to service_role;
-- the gate for an SMS of `p_purpose` from workflow p_name to p_contact, at p_at (a Wednesday, noon in Chicago, unless given)
create function pg_temp.gate(p_client bigint, p_contact bigint, p_name text, p_purpose text default 'transactional',
                             p_at timestamptz default '2026-10-14 12:00 America/Chicago', p_anyway boolean default false) returns jsonb language sql as $$
  select private.send_gate(p_client, p_contact, 'sms', p_purpose, (select id from public.workflows where name = p_name), null, null, p_anyway, p_at);
$$;
create function pg_temp.missed_consents(p_contact bigint) returns bigint language sql as $$
  select count(*) from public.consents where contact_id = p_contact and source = 'missed_call';
$$;

-- ---------------------------------------------------------------- the consent call_record records

set local role service_role;
select pg_temp.missed((select a from fx), (select k from fx), 'CAanswered', true);
reset role;
select is(pg_temp.missed_consents((select k from fx)), 0::bigint, 'an answered call records no consent');
select is(pg_temp.gate((select a from fx), (select k from fx), 'TB') ->> 'reason', 'NO_CONSENT', 'so a text after it has no consent');

set local role service_role;
select pg_temp.missed((select a from fx), (select k from fx), 'CA1');
select pg_temp.missed((select a from fx), (select k from fx), 'CA1'); -- the same call's end again
reset role;
select is((select array[channel, purpose, status, evidence] from consents where contact_id = (select k from fx) and source = 'missed_call'),
  array['sms', 'transactional', 'granted', 'call ' || (select id from calls where provider_call_id = 'CA1')],
  'a missed call records the caller''s transactional SMS consent, once per call, naming the call');

-- ---------------------------------------------------------------- gate 1

select is(pg_temp.gate((select a from fx), (select k from fx), 'TB') ->> 'decision', 'send',
  'a transactional text in a workflow started only by a missed call passes gate 1 and every other gate');
select is(pg_temp.gate((select a from fx), (select k from fx), 'TB', 'marketing') ->> 'reason', 'TEXT_BACK_BLOCKED', 'a marketing text after call.missed is still blocked');
select is(pg_temp.gate((select a from fx), (select k from fx), 'TE') ->> 'reason', 'TEXT_BACK_BLOCKED', 'a text after call.ended is still blocked');
select is(pg_temp.gate((select a from fx), (select k from fx), 'TM') ->> 'reason', 'TEXT_BACK_BLOCKED',
  'a workflow with another trigger beside Missed call is still blocked');

-- ---------------------------------------------------------------- every other gate still applies

select is(pg_temp.gate((select a from fx), (select k from fx), 'TB', 'transactional', '2026-10-14 22:30 America/Chicago') ->> 'reason', 'QUIET_HOURS',
  'quiet hours hold it');
select is(pg_temp.gate((select a from fx), (select k from fx), 'TB', 'transactional', '2026-10-14 22:30 America/Chicago', true) ->> 'reason', 'QUIET_HOURS',
  'send_anyway does not skip quiet hours (Task 38: it skips only the closed-day hold)');
insert into contact_dnd (client_id, contact_id, channel, source) select a, k, 'sms', 'manual' from fx;
select is(pg_temp.gate((select a from fx), (select k from fx), 'TB') ->> 'reason', 'DND', 'Do not disturb blocks it');
delete from contact_dnd;
update messaging_settings set holds = '{"all": true}' where client_id = (select a from fx);
select is(pg_temp.gate((select a from fx), (select k from fx), 'TB') ->> 'reason', 'COUNSEL_HOLD', 'the owner''s pause of all messages blocks it');
update messaging_settings set holds = '{}' where client_id = (select a from fx);
update messaging_settings set a2p_status = 'submitted' where client_id = (select a from fx);
select is(pg_temp.gate((select a from fx), (select k from fx), 'TB') ->> 'reason', 'A2P_NOT_APPROVED', 'texting not yet approved blocks it');
update messaging_settings set a2p_status = 'approved' where client_id = (select a from fx);

-- Ruling EN189 (Task 72's review): only a text that went makes the next one not the first; the caps still count a stuck one
insert into messages (client_id, contact_id, channel, direction, purpose, status, created_at)
  select a, k, 'sms', 'out', 'transactional', 'unknown', '2026-10-14 11:00 America/Chicago' from fx;
select is(pg_temp.gate((select a from fx), (select k from fx), 'TB') ->> 'first_sms', 'true',
  'a contact whose only earlier text is unknown still gets the first-text intro');
update messaging_settings set sms_per_day = 1 where client_id = (select a from fx);
select is(pg_temp.gate((select a from fx), (select k from fx), 'TB') ->> 'reason', 'CAP_SMS', 'the daily cap still counts the unknown text');
update messaging_settings set sms_per_day = 3 where client_id = (select a from fx);
update messages set status = 'delivered' where contact_id = (select k from fx);
select is(pg_temp.gate((select a from fx), (select k from fx), 'TB') ->> 'first_sms', 'false', 'once a text went, the next is not the first');
delete from messages;

-- the caller texted STOP: no consent, no text
set local role service_role;
select public.sms_opt_out((select a from fx), '+13125550112', 'stop');
select pg_temp.missed((select a from fx), (select j from fx), 'CA2');
reset role;
select is(pg_temp.missed_consents((select j from fx)), 0::bigint, 'a caller who texted STOP gets no consent row');
select is(pg_temp.gate((select a from fx), (select j from fx), 'TB') ->> 'decision', 'block', 'and no text (the STOP set Do not disturb, Task 28b)');
-- a revoked consent alone (STOP lifted at Twilio's side but the contact's latest SMS consent revoked) also records nothing
delete from private.sms_suppressions;
set local role service_role;
select pg_temp.missed((select a from fx), (select j from fx), 'CA3');
reset role;
select is(pg_temp.missed_consents((select j from fx)), 0::bigint, 'a caller whose latest SMS consent is revoked gets no consent row');

-- review M1: a later marketing grant does not undo a revoked transactional consent
insert into contacts (client_id, first_name, phone, timezone) select a, 'Max', '+13125550114', 'America/Chicago' from fx;
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select a, k.id, 'sms', v.p, v.s, 'form', now() - v.ago
  from fx, contacts k, (values ('transactional', 'revoked', interval '2 days'), ('marketing', 'granted', interval '1 day')) v (p, s, ago)
  where k.first_name = 'Max';
set local role service_role;
select pg_temp.missed((select a from fx), (select id from contacts where first_name = 'Max'), 'CA5');
reset role;
select is(pg_temp.missed_consents((select id from contacts where first_name = 'Max')), 0::bigint,
  'a caller whose latest transactional SMS consent is revoked gets no consent row, even after a later marketing grant');

-- a funding client: texts are status updates only (gate 2a), a missed call's reply is not one
update messaging_settings set sms_provider = 'ghl', a2p_provider = 'ghl' where client_id = (select f from fx);
set local role service_role;
select pg_temp.missed((select f from fx), (select kf from fx), 'CA4');
reset role;
select is(pg_temp.gate((select f from fx), (select kf from fx), 'FB') ->> 'reason', 'SMS_CONTENT_CLASS',
  'a funding client''s text after call.missed is still blocked by gate 2a');
update messaging_settings set sms_provider = 'twilio', a2p_provider = 'twilio' where client_id = (select f from fx);
-- Ruling EN962 (F2-N): a funding client may text through Twilio, and gate 2a's content rule still refuses the reply there
select is(pg_temp.gate((select f from fx), (select kf from fx), 'FB') ->> 'reason', 'SMS_CONTENT_CLASS',
  'and through Twilio too, by the same content rule (EN962)');

-- the definer stays service-role only
select ok(not has_function_privilege('authenticated', 'public.call_record(bigint, jsonb)', 'execute')
          and has_function_privilege('service_role', 'public.call_record(bigint, jsonb)', 'execute'),
  'call_record: service role only');

select * from finish();
rollback;
