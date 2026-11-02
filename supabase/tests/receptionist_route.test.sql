begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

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

-- Task RXa-3a (spec rx-receptionist-spec.md revision 2.2, §6 step 1, §7.5 rule 9, §9.6; C291, NI1): the voice route's database side.
--  * private.receptionist_refusal: session begin's checks in one function (C291): a client in Deleted, a demo agency, the number (calls on,
--    receptionist not off), the settings (live), the entitlements, the blocked list and the per-caller limit.
--  * public.receptionist_in_check: the `in` step's read-only check through the same function, before the call row exists; it writes and
--    takes nothing, and gives the same code session begin would.
--  * public.receptionist_session_begin re-created to call it (newest body: 20261101201147_receptionist_data.sql).
--  * public.receptionist_key_rotate re-created (same body) to count a reconnect: a rotation after a claimed socket is one; the key step's
--    rotation of a key never used is not.
-- Fixtures (superuser; rolled back at the end): agency 1: A (Starter: the receptionist, 300 minutes; contact Ann), F (funding pack), H (a
-- pack flagged hipaa after the client was made), N (no plan), Z (put in Deleted later). Agency 2 (its offer has no AI Plus minutes limit): C. Agency 3 (demo): D. Every client has one
-- number with calls on and the receptionist always answering, a live receptionist that does not record, and its own Twilio account.
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', false), ('agency-3', true);
insert into agency_offer (agency_id, addons) select id, '{"ai": {"growth": {"caps": {"ai_voice_minutes": null}}}}' from agencies where name = 'agency-2';
insert into packs (key, version, archetype, name, definition) values ('rx-route-health', 1, 'a', 'Health', '{}');
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select a.id, v.c, v.p, v.pv, 'America/Chicago' from agencies a
  join (values ('agency-1', 'A', null, null), ('agency-1', 'F', 'funding', null), ('agency-1', 'H', 'rx-route-health', 1), ('agency-1', 'N', null, null),
               ('agency-1', 'Z', null, null), ('agency-2', 'C', null, null), ('agency-3', 'D', null, null)) v (n, c, p, pv)
  on v.n = a.name;
update packs set definition = '{"compliance_flags": ["hipaa"]}' where key = 'rx-route-health'; -- flagged after the client was made
insert into client_plans (client_id, plan_key) select id, 'starter' from clients where name <> 'N';
insert into contacts (client_id, first_name, phone) select id, 'Ann', '+13125550111' from clients where name = 'A';
insert into phone_numbers (client_id, provider, e164, provider_ref, voice_on, receptionist_mode)
  select id, 'twilio', '+1312555' || lpad((id % 10000)::text, 4, '0'), 'PN' || md5(id::text), true, 'always' from clients;
insert into messaging_settings (client_id, twilio_account_sid) select id, 'AC' || md5(id::text) from clients;
insert into receptionist_settings (client_id, status, record) select id, 'live', false from clients;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f, (select id from clients where name = 'H') as h,
       (select id from clients where name = 'N') as n, (select id from clients where name = 'Z') as z, (select id from clients where name = 'C') as c,
       (select id from clients where name = 'D') as d,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as k,
       (select 'AC' || md5(id::text) from clients where name = 'A') as acct;
grant select on fx to service_role;

-- the client's number; the `in` check for a caller; a new call and session begin for it (as the route calls them)
create function pg_temp.num(p_client bigint) returns bigint language sql as $$ select id from public.phone_numbers where client_id = p_client $$;
create function pg_temp.check(p_client bigint, p_from text default '+13125550111') returns text language sql as $$
  select public.receptionist_in_check(p_client, pg_temp.num(p_client), p_from);
$$;
create function pg_temp.call(p_client bigint, p_sid text) returns bigint language sql as $$
  select public.call_record(p_client, jsonb_build_object('provider', 'twilio', 'provider_call_id', p_sid, 'direction', 'in', 'phone_number_id', pg_temp.num(p_client)));
$$;
create function pg_temp.begin(p_client bigint, p_sid text, p_from text default '+13125550111') returns text language sql as $$
  select coalesce(public.receptionist_session_begin(p_client, pg_temp.call(p_client, p_sid), p_from) ->> 'handoff', 'session');
$$;
-- C291: the `in` check and session begin give the same answer for the same caller (null from the check is a session from begin)
create function pg_temp.agree(p_client bigint, p_sid text, p_from text default '+13125550111') returns text language sql as $$
  select coalesce(pg_temp.check(p_client, p_from), 'session') || '=' || pg_temp.begin(p_client, p_sid, p_from);
$$;
create function pg_temp.minutes(p_client bigint) returns bigint language sql as $$
  select coalesce((select used from public.usage_counters where client_id = p_client and metric = 'ai_voice_minutes' and month = private.usage_month(p_client)), 0);
$$;
create function pg_temp.used(p_client bigint, p_used bigint) returns void language sql as $$
  insert into public.usage_counters (client_id, metric, month, used) values (p_client, 'ai_voice_minutes', private.usage_month(p_client), p_used)
  on conflict (client_id, metric, month) do update set used = excluded.used;
$$;
create function pg_temp.past(p_client bigint, p_sid text, p_from text, p_minutes int) returns void language sql as $$
  insert into public.receptionist_sessions (client_id, call_id, kind, caller_sha256, key_sha256, notice_sent_at, minutes_taken)
  values (p_client, pg_temp.call(p_client, p_sid), 'live', private.phone_hash(coalesce(p_from, 'withheld')), sha256('k'::bytea), now(), p_minutes);
$$;
grant execute on function pg_temp.check(bigint, text), pg_temp.num(bigint) to service_role;

-- ---------------------------------------------------------------- who may call them, and how they are made

select is((select array_agg(has_function_privilege(r, 'public.receptionist_in_check(bigint, bigint, text)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'the `in` check is the service role''s only');
select is((select array_agg(has_function_privilege(r, 'private.receptionist_refusal(bigint, bigint, bytea)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'the shared checks are no API role''s');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.receptionist_session_begin(bigint, bigint, text)', 'public.receptionist_key_rotate(bigint, uuid)']) f, unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true], 'the re-created begin and rotation keep their grants: the service role''s only');
select is((select count(*) from pg_proc where proname in ('receptionist_in_check', 'receptionist_refusal', 'receptionist_session_begin', 'receptionist_key_rotate')
             and prosecdef and proconfig @> array['search_path=""']), 4::bigint, 'each is a security definer with an empty search_path');
select is((select provolatile::text from pg_proc where proname = 'receptionist_in_check'), 's', 'the `in` check is read-only (stable)');
select is((select count(*) from pg_proc where proname in ('receptionist_in_check', 'receptionist_session_begin') and prosrc like '%private.receptionist_refusal(%'), 2::bigint,
  'the `in` check and session begin both call the one shared function (C291), so they never drift');
select is((select count(*) from pg_proc where proname = 'receptionist_session_begin' and prosrc ~ 'blocked_callers|receptionist_blocked|receptionist_settings|is_demo'), 0::bigint,
  '... and begin keeps none of the checks for itself');

set local role service_role;
select is(pg_temp.check((select a from fx)), null, 'the service role checks a call in: a live receptionist may answer');
reset role;

-- ---------------------------------------------------------------- the `in` check: the same codes session begin gives, read only

select is(pg_temp.agree((select a from fx), 'CAQ1'), 'session=session', 'a live receptionist with a minute left: both answer');
select is(pg_temp.agree((select f from fx), 'CAQ2'), 'RC001=RC001', 'a funding client: RC001 from both');
select is(pg_temp.agree((select h from fx), 'CAQ3'), 'RC001=RC001', 'a healthcare pack: RC001 from both');
select is(pg_temp.agree((select n from fx), 'CAQ4'), 'RC002=RC002', 'no plan: RC002 from both');
select is(pg_temp.agree((select c from fx), 'CAQ5'), 'RC018=RC018', 'no receptionist minutes limit: RC018 from both');
select is(pg_temp.agree((select d from fx), 'CAQ6'), 'demo=demo', 'a demo agency: demo from both');
create temp table zcall as select pg_temp.call((select z from fx), 'CAQ7') as id; -- its call, made before it went to Deleted (call_record writes nothing after)
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where name = 'Z';
select is(coalesce(pg_temp.check((select z from fx)), 'session') || '=' || (public.receptionist_session_begin((select z from fx), (select id from zcall), '+13125550111') ->> 'handoff'),
  'not_live=not_live', 'a client in Deleted: not_live from both (EN100)');
insert into ai_usage (client_id, month, cost_microcents, calls) select a, private.usage_month(a), 2000 * 1000000, 1 from fx;
select is(pg_temp.agree((select a from fx), 'CAQ8'), 'RC006=RC006', 'the AI cap reached: RC006 from both');
delete from ai_usage where client_id = (select a from fx);
select pg_temp.used((select a from fx), 300);
select is(pg_temp.agree((select a from fx), 'CAQ9'), 'RC005=RC005', 'no minute left: RC005 from both');
select is(pg_temp.minutes((select a from fx)), 300::bigint, '... and the meter is only read');
select pg_temp.used((select a from fx), 0);
update receptionist_settings set status = 'paused', paused_reason = 'owner' where client_id = (select a from fx);
select is(pg_temp.agree((select a from fx), 'CAQ10'), 'paused=paused', 'a paused receptionist: paused from both');
update receptionist_settings set status = 'draft', paused_reason = null where client_id = (select a from fx);
select is(pg_temp.agree((select a from fx), 'CAQ11'), 'not_live=not_live', 'a draft one: not_live from both');
update receptionist_settings set status = 'live' where client_id = (select a from fx);
update phone_numbers set receptionist_mode = 'off' where client_id = (select a from fx);
select is(pg_temp.agree((select a from fx), 'CAQ12'), 'not_live=not_live', 'the number''s receptionist off: not_live from both');
update phone_numbers set receptionist_mode = 'backup', voice_on = false where client_id = (select a from fx);
select is(pg_temp.agree((select a from fx), 'CAQ13'), 'not_live=not_live', 'calls off on the number: not_live from both');
update phone_numbers set voice_on = true where client_id = (select a from fx);
select is(pg_temp.check((select a from fx)), null, 'backup mode: the receptionist may take a call nobody accepts');

-- §9.6: the blocked list and the per-caller limit, withheld numbers in one bucket
insert into private.blocked_callers (client_id, number_sha256, last4) select a, private.phone_hash('+13125550188'), '0188' from fx;
select is(pg_temp.agree((select a from fx), 'CAQ14', '+13125550188'), 'RC015=RC015', 'a blocked number: RC015 from both');
-- EN536 (M2): a block holds whenever the number's receptionist is not off: paused, or with no minute left, the blocked caller is still RC015
update receptionist_settings set status = 'paused', paused_reason = 'owner' where client_id = (select a from fx);
select is(pg_temp.agree((select a from fx), 'CAQ14a', '+13125550188'), 'RC015=RC015', 'a blocked number while paused: RC015 from both (M2)');
update receptionist_settings set status = 'live', paused_reason = null where client_id = (select a from fx);
select pg_temp.used((select a from fx), 300);
select is(pg_temp.agree((select a from fx), 'CAQ14b', '+13125550188'), 'RC015=RC015', '... and with no minute left (M2)');
select pg_temp.used((select a from fx), 0);
update phone_numbers set receptionist_mode = 'off' where client_id = (select a from fx);
select is(pg_temp.agree((select a from fx), 'CAQ14c', '+13125550188'), 'not_live=not_live', '... but not on a number whose receptionist is off');
update phone_numbers set receptionist_mode = 'backup' where client_id = (select a from fx);
select pg_temp.past((select a from fx), 'CAQ15', '+13125550177', 1), pg_temp.past((select a from fx), 'CAQ16', '+13125550177', 1), pg_temp.past((select a from fx), 'CAQ17', '+13125550177', 1);
select is(pg_temp.agree((select a from fx), 'CAQ18', '+13125550177'), 'caller_limit=caller_limit', 'a fourth answered call today: caller_limit from both');
select pg_temp.past((select a from fx), 'CAQ19', null, 30);
select is(pg_temp.agree((select a from fx), 'CAQ20', null), 'caller_limit=caller_limit', 'withheld callers share one bucket in both');
select is(pg_temp.agree((select a from fx), 'CAQ21', '+13125550176'), 'session=session', '... which no numbered caller shares');

create temp table quiet as select (select count(*) from receptionist_sessions) as sessions, (select count(*) from calls) as calls, pg_temp.minutes((select a from fx)) as minutes;
select pg_temp.check(c) from (values ((select a from fx)), ((select f from fx)), ((select d from fx))) v (c);
select pg_temp.check((select a from fx), '+13125550188'), pg_temp.check((select a from fx), null);
select is((select array[(select count(*) from receptionist_sessions), (select count(*) from calls), pg_temp.minutes((select a from fx))] from quiet),
          (select array[sessions, calls, minutes] from quiet), 'the `in` check writes no session and no call, and takes no minute');
select throws_ok($$select public.receptionist_in_check((select a from fx), pg_temp.num((select a from fx)), '3125550111')$$, '22023', null,
  'a caller''s number is E.164 or withheld (null)');
select throws_ok($$select public.receptionist_in_check((select a from fx), null, '+13125550111')$$, '22023', null, 'the number is named');
select is(public.receptionist_in_check((select a from fx), pg_temp.num((select f from fx)), '+13125550111'), 'not_live', 'another client''s number is no number of this client');

-- ---------------------------------------------------------------- session begin, re-created

select is(public.receptionist_session_begin((select a from fx), pg_temp.call((select a from fx), 'CAQ22'), '+13125550111') ?& array['session', 'key'], true,
  'begin still answers a session and its key');
select public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CAQ23", "direction": "in", "answered": true}');
select is(public.receptionist_session_begin((select a from fx), (select id from calls where provider_call_id = 'CAQ23'), '+13125550111') ->> 'handoff', 'call_over',
  '... still hands off a call a person answered');
select throws_ok($$select public.receptionist_session_begin((select c from fx), (select id from calls where provider_call_id = 'CAQ23'), null)$$, 'P0002', null,
  '... and refuses another client''s call');

-- ---------------------------------------------------------------- the rotation counts a reconnect (§7.5 rule 9, NI1)

create temp table r1 as select public.receptionist_session_begin((select a from fx), pg_temp.call((select a from fx), 'CAQ30'), '+13125550111') as r;
create function pg_temp.row(p_begun jsonb) returns public.receptionist_sessions language sql as $$
  select * from public.receptionist_sessions where id = (p_begun ->> 'session')::uuid;
$$;
-- the key step: the key of the notice's stream was never used, so its new key starts no reconnect
create temp table k1 as select public.receptionist_key_rotate((select a from fx), (r ->> 'session')::uuid) as k from r1;
select is((select array[(p).socket_gen, (p).reconnects] from (select pg_temp.row(r) as p from r1) x), array[1, 0], 'a rotation of a key never used is no reconnect (the key step)');
select is(public.receptionist_socket_claim((select a from fx), (r ->> 'session')::uuid, (select k from k1), 'CAQ30', (select acct from fx)), 1, 'its new key opens the socket at generation 1') from r1;
-- relay: the socket that claimed dropped with no next
create temp table k2 as select public.receptionist_key_rotate((select a from fx), (r ->> 'session')::uuid) as k from r1;
select is((select array[(p).socket_gen, (p).reconnects] from (select pg_temp.row(r) as p from r1) x), array[2, 1], 'a rotation after a claimed socket is a reconnect');
select is((select ((p).key_used_at is null and (p).socket_open_at is null and (p).key_sha256 = sha256(convert_to((select k from k2), 'UTF8')))::text from (select pg_temp.row(r) as p from r1) x),
  'true', '... which still clears the lock and keeps only the new key''s hash (NI1)');
select is(public.receptionist_key_rotate((select c from fx), (r ->> 'session')::uuid), null, 'another client cannot rotate it') from r1;

select * from finish();
rollback;
