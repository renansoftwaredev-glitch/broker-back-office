begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(65);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task C174 (C169; Rulings EN350, EN353; R4b-4 re-review n4). Calls go to US and Canada geographic numbers and the US territories, and now:
--  (a) every forward number is checked by the same rule when it is saved (number_calls_set, CL013); a number stored before the rule stays
--      stored but is not rung (public.ring_to, the inbound route's forward list);
--  (b) a per-client switch, "Allow calls to other countries" (messaging_settings.calls_abroad, off by default, owners only through
--      calls_abroad_set, audited in its own words, messaging.calls_abroad_on and _off): on, call_start, call_connect and forwarding take numbers outside the +1 area;
--      every +1 number keeps the US and Canada list whatever the switch says (Ruling EN361: the Caribbean and Pacific codes such as 876 and
--      809, premium 900 and 976, N11 and non-geographic numbers).
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'admin@a.example');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select id, v.u::uuid, v.r from agencies cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('22222222-2222-2222-2222-222222222222', 'admin')) v (u, r);
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', '+13125550100', 'PN' || md5('a') from clients;
insert into messaging_settings (client_id, sms_provider, a2p_status, a2p_provider) select id, 'twilio', 'approved', 'twilio' from clients;
insert into user_call_settings (user_id, mode, cell_e164) values ('11111111-1111-1111-1111-111111111111', 'phone', '+13125550190');
-- a zone where it is afternoon now, so no quiet-hours question; one of these ten always is
create temp table zones as
select (select z from unnest(array['Pacific/Honolulu', 'America/Los_Angeles', 'America/Chicago', 'America/Sao_Paulo', 'Europe/London', 'Europe/Moscow',
                                   'Asia/Kolkata', 'Asia/Shanghai', 'Australia/Sydney', 'Pacific/Auckland']) z
        where extract(hour from now() at time zone z) between 12 and 17 limit 1) as open;
insert into contacts (client_id, first_name, phone, timezone)
  select c.id, v.f, v.p, (select open from zones) from clients c
  cross join (values ('Us', '+13125550111'), ('Uk', '+442079460958'), ('Jm', '+18765550111'), ('Dr', '+18095550111'), ('Iprs', '+97912345678'), ('Prem', '+19005550111'), ('Ex', '+13129765011'),
                     ('N11', '+19115550111'), ('Ng', '+15005550111')) v (f, p);

create function pg_temp.as_user(p_user text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2', 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$$;
create function pg_temp.start(p_first text) returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  return public.call_start((select id from clients), (select id from contacts where first_name = p_first), (select id from phone_numbers), repeat('ab', 32));
end;
$$;
create function pg_temp.switch(p_user text, p_on boolean) returns void language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  perform public.calls_abroad_set((select id from clients), p_on);
end;
$$;
create function pg_temp.forward(p_to text[]) returns void language sql as $$
  select public.number_calls_set((select id from clients), (select id from phone_numbers), true, p_to, 20, null, null, null);
$$;
grant execute on function pg_temp.as_user(text), pg_temp.start(text), pg_temp.switch(text, boolean) to authenticated;
grant select on zones to authenticated;

-- ---------------------------------------------------------------- the switch: off by default, owners only, audited

select is((select calls_abroad from messaging_settings), false, 'calls to other countries are off by default');
select ok((select prosecdef from pg_proc where oid = 'public.calls_abroad_set(bigint, boolean)'::regprocedure), 'calls_abroad_set runs as its owner');
select ok((select proconfig from pg_proc where oid = 'public.calls_abroad_set(bigint, boolean)'::regprocedure) @> array['search_path=""'],
  'calls_abroad_set has an empty search path');
select is(
  (select array_agg(r.rolname::text order by r.rolname::text) from pg_roles r
    where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.rolname, 'public.calls_abroad_set(bigint, boolean)', 'execute')),
  array['authenticated'], 'calls_abroad_set: members (owners only, checked inside), never anon');
select ok(not has_column_privilege('authenticated', 'public.messaging_settings', 'calls_abroad', 'UPDATE'), 'members cannot write the switch directly');

select throws_ok($$select pg_temp.start('Uk')$$, 'CL010', null, 'off: a number in another country is refused');
reset role;
select throws_ok($$select pg_temp.switch('22222222-2222-2222-2222-222222222222', true)$$, 'CL012', null, 'an admin cannot turn it on');
reset role;
select is((select calls_abroad from messaging_settings), false, 'and it stays off');
select lives_ok($$select pg_temp.switch('11111111-1111-1111-1111-111111111111', true)$$, 'an owner turns it on');
reset role;
select is((select calls_abroad from messaging_settings), true, 'it is on');
select is((select array_agg((a.action, a.actor_user_id, a.object_type, a.object_id)::text) from audit_log a where a.action like 'messaging.calls_abroad%'),
          array[('messaging.calls_abroad_on', '11111111-1111-1111-1111-111111111111'::uuid, 'calls_abroad', (select id from clients)::text)::text],
  'audited in its own words, in the owner''s name');
select is((select count(*)::int from audit_log a where a.action = 'settings.messaging_settings.update'), 0, 'and not as a change of the sending rules');
select lives_ok($$select pg_temp.switch('11111111-1111-1111-1111-111111111111', true)$$, 'turning it on again changes nothing');
reset role;
select is((select count(*)::int from audit_log a where a.action like 'messaging.calls_abroad%'), 1, 'and writes no second line');

-- ---------------------------------------------------------------- on: outside the +1 area rings; every +1 number keeps the list (EN361)

select ok((pg_temp.start('Uk') ->> 'call_id') is not null, 'on: a UK number rings');
reset role;
update calls set status = 'ended', created_at = now() - interval '2 minutes';
select throws_ok($$select pg_temp.start('Jm')$$, 'CL010', null, 'on: Jamaica (876) is still refused (EN361)');
reset role;
select throws_ok($$select pg_temp.start('Dr')$$, 'CL010', null, 'on: the Dominican Republic (809) is still refused (EN361)');
reset role;
update calls set status = 'ended', created_at = now() - interval '2 minutes';
select throws_ok($$select pg_temp.start('Prem')$$, 'CL010', null, 'on: premium 900 is still refused');
reset role;
select throws_ok($$select pg_temp.start('Ex')$$, 'CL010', null, 'on: the premium 976 exchange is still refused');
reset role;
select throws_ok($$select pg_temp.start('N11')$$, 'CL010', null, 'on: an N11 code (911) is still refused');
reset role;
select throws_ok($$select pg_temp.start('Ng')$$, 'CL010', null, 'on: a non-geographic 500 number is still refused');
reset role;
-- the person's own cell (My calls) stays a US or Canada number whatever the client's switch says (concern 3): one outside the +1 area
-- cannot be saved, and a +1 one the list refuses is refused at Call (CL011)
select throws_ok($$update user_call_settings set cell_e164 = '+442079460958'$$, '23514', null, 'on: a cell outside the +1 area cannot be saved');
update user_call_settings set cell_e164 = '+18765550190';
select throws_ok($$select pg_temp.start('Uk')$$, 'CL011', null, 'on: a Jamaica (876) cell is still refused at Call (CL011)');
reset role;
update user_call_settings set cell_e164 = '+13125550190';
select ok((pg_temp.start('Us') ->> 'call_id') is not null, 'on: a US number rings as before');
reset role;
-- call_connect checks the number again as the call connects; since Task R6a-6 (EN443) it dials only the number checked at Call
create temp table ringing as select id from calls where status = 'ringing_agent' order by id desc limit 1;
update contacts set phone = '+442079460958' where first_name = 'Us';
select is(public.call_connect((select id from clients), (select id from ringing), 'CA' || repeat('1', 32)), null,
  'on: a phone changed to a UK number while the cell rang is not dialled (only the number checked at Call is: R6a-6)');
update calls set status = 'ringing_agent', provider_call_id = 'pending-x' where id = (select id from ringing);
update contacts set phone = '+19005550111' where first_name = 'Us';
select is(public.call_connect((select id from clients), (select id from ringing), 'CA' || repeat('1', 32)), null, 'on: one changed to premium is not');
update contacts set phone = '+18765550111' where first_name = 'Us';
select is(public.call_connect((select id from clients), (select id from ringing), 'CA' || repeat('1', 32)), null, 'on: nor one changed to Jamaica (876)');
update contacts set phone = '+13125550111' where first_name = 'Us';
update calls set status = 'ended', created_at = now() - interval '2 minutes';

-- ---------------------------------------------------------------- forward numbers: checked on save by the same rule

select lives_ok($$select pg_temp.forward(array['+442079460958', '+13125550123'])$$, 'on: a UK forward number is saved');
select throws_ok($$select pg_temp.forward(array['+13125550123', '+19005550123'])$$, 'CL013', null, 'on: a premium forward number is refused on save');
select throws_ok($$select pg_temp.forward(array['+19115550123'])$$, 'CL013', null, 'on: an N11 forward number is refused on save');
select throws_ok($$select pg_temp.forward(array['+18765550123'])$$, 'CL013', null, 'on: a Jamaica (876) forward number is refused on save (EN361)');
select is((select forward_to from phone_numbers), array['+442079460958', '+13125550123'], 'and the saved numbers stay as they were');
select is((select public.ring_to(n) from phone_numbers n), array['+442079460958', '+13125550123'], 'on: both ring');

-- Fix round 1 (review I-1): the ITU's global codes are not countries, so the switch never opens them (List of Recommendation ITU-T E.164
-- assigned country codes, position on 15 December 2016, annex to ITU Operational Bulletin 1114; 878, 888 and 991 are unassigned now)
select is(private.call_refused('+' || g.code || '12345678', true), true, format('on: +%s (%s) is refused', g.code, g.what))
  from (values ('800', 'international freephone'), ('808', 'international shared cost'), ('878', 'personal telecommunications'),
               ('979', 'international premium rate'), ('991', 'public correspondence trial'), ('870', 'Inmarsat'),
               ('881', 'global mobile satellite'), ('882', 'international networks'), ('883', 'international networks'),
               ('888', 'disaster relief')) g (code, what);
select is(private.call_refused(n, true), false, format('on: %s, a country code with the same first digits, is not', n))
  from unnest(array['+97112345678', '+88612345678', '+8801712345678']) n;
select throws_ok($$select pg_temp.start('Iprs')$$, 'CL010', null, 'on: a +979 contact is refused at Call');
reset role;
select throws_ok($$select pg_temp.forward(array['+88161234567'])$$, 'CL013', null, 'on: a +881 forward number is refused on save');
update phone_numbers set forward_to = array['+88213123456', '+442079460958'];
select is((select public.ring_to(n) from phone_numbers n), array['+442079460958'], 'on: a stored +882 forward number is not rung');
update phone_numbers set forward_to = array['+442079460958', '+13125550123'];

-- off again: the UK number stays stored, is not rung, and a save that keeps it is refused
select lives_ok($$select pg_temp.switch('11111111-1111-1111-1111-111111111111', false)$$, 'an owner turns it off');
reset role;
select is((select calls_abroad from messaging_settings), false, 'it is off');
select is((select a.action from audit_log a where a.action like 'messaging.calls_abroad%' order by a.id desc limit 1), 'messaging.calls_abroad_off',
  'audited as stopped');
select is((select forward_to from phone_numbers), array['+442079460958', '+13125550123'], 'off: the UK forward number stays stored');
select is((select public.ring_to(n) from phone_numbers n), array['+13125550123'], 'off: it is skipped when a call rings, the US one rings');
select throws_ok($$select pg_temp.forward(array['+442079460958', '+13125550123'])$$, 'CL013', null, 'off: a save that keeps it is refused');
select throws_ok($$select pg_temp.forward(array['+18765550123'])$$, 'CL013', null, 'off: a Jamaica (876) forward number is refused');
select lives_ok($$select pg_temp.forward(array['+13125550123', '+14165550123', '+17875550123'])$$, 'off: US, Canada and Puerto Rico are saved');
select throws_ok($$select pg_temp.start('Uk')$$, 'CL010', null, 'off: a UK contact is refused again');
reset role;
-- a number stored before the rule (any country, premium too): stored, never rung
update phone_numbers set forward_to = array['+19005550123', '+13125550123'];
select is((select public.ring_to(n) from phone_numbers n), array['+13125550123'], 'a premium number stored before the rule is never rung');
update messaging_settings set calls_abroad = true;
update phone_numbers set forward_to = array['+18765550123', '+442079460958'];
select is((select public.ring_to(n) from phone_numbers n), array['+442079460958'], 'on: a stored Jamaica (876) number is never rung, the UK one is');
update messaging_settings set calls_abroad = false;
update phone_numbers set forward_to = '{}';
select is((select public.ring_to(n) from phone_numbers n), '{}'::text[], 'no forward number: none rings');

-- ---------------------------------------------------------------- the functions

select is(
  (select array_agg(r.rolname::text order by r.rolname::text) from pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.rolname, 'public.ring_to(public.phone_numbers)', 'execute')),
  array['service_role'], 'ring_to: the server only');
select is(
  (select array_agg(r.rolname::text order by r.rolname::text) from pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.rolname, 'public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean)', 'execute')),
  array['service_role'], 'number_calls_set: the server only (its grants restated)');
select is((select count(*)::int from pg_proc where proname in ('call_start', 'call_connect', 'number_calls_set', 'calls_abroad_set', 'ring_to')), 5,
  'one of each, no overload');
select is(
  (select array_agg(r.rolname::text order by r.rolname::text) from pg_roles r
    where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.rolname, 'public.call_start(bigint, bigint, bigint, text, boolean, text, text)', 'execute')),
  array['authenticated'], 'call_start: members, never anon (its grants restated)');

select * from finish();
rollback;
