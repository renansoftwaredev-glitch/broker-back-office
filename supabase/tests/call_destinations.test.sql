begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(21);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R4b-4 fix round 1, I-1 (Ruling EN350): call_start calls US and Canada geographic numbers only. A contact whose number is a
-- premium (900, 976), N11, the NANP's other countries (Caribbean, Atlantic), non-geographic or non-NANP number is
-- refused with CL010 and nothing is written; a US and a Canadian number, and the US territories (EN353), ring as before. The same list is the dialer's (words.ts).
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'owner@a.example');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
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
  cross join (values ('Us', '+13125550111'), ('Ca', '+14165550111'), ('Jm', '+18765550111'), ('Dr', '+18095550111'), ('Prem', '+19005550111'),
                     ('Ex', '+13129765011'), ('N11', '+19115550111'), ('Ng', '+15005550111'), ('Pr', '+17875550111'), ('Gu', '+16715550111'),
                     ('Uk', '+442079460958')) v (f, p);

create function pg_temp.start(p_first text) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'session_id', '11111111-1111-1111-1111-111111111111', 'aal', 'aal2')::text, true);
  set local role authenticated;
  return public.call_start((select id from clients), (select id from contacts where first_name = p_first), (select id from phone_numbers), repeat('ab', 32));
end;
$$;
grant execute on function pg_temp.start(text) to authenticated;
grant select on zones to authenticated;

select throws_ok($$select pg_temp.start('Jm')$$, 'CL010', null, 'Jamaica (876): refused');
reset role;
select throws_ok($$select pg_temp.start('Dr')$$, 'CL010', null, 'the Dominican Republic (809): refused');
reset role;
select throws_ok($$select pg_temp.start('Prem')$$, 'CL010', null, 'premium 900: refused');
reset role;
select throws_ok($$select pg_temp.start('Ex')$$, 'CL010', null, 'the premium 976 exchange in a US area code: refused');
reset role;
select throws_ok($$select pg_temp.start('N11')$$, 'CL010', null, 'an N11 code (911): refused');
reset role;
select throws_ok($$select pg_temp.start('Ng')$$, 'CL010', null, 'non-geographic 500: refused');
reset role;
select throws_ok($$select pg_temp.start('Uk')$$, 'CL010', null, 'outside the NANP: refused');
reset role;
select is((select count(*)::int from calls), 0, 'a refused call writes nothing');
select ok((pg_temp.start('Us') ->> 'call_id') is not null, 'a US number rings');
reset role;
update calls set status = 'ended', created_at = now() - interval '2 minutes';
select ok((pg_temp.start('Ca') ->> 'call_id') is not null, 'a Canadian number (416) rings');
reset role;
-- Ruling EN353: the US territories are US customers
update calls set status = 'ended', created_at = now() - interval '2 minutes';
select ok((pg_temp.start('Pr') ->> 'call_id') is not null, 'Puerto Rico (787) rings (EN353)');
reset role;
update calls set status = 'ended', created_at = now() - interval '2 minutes';
select ok((pg_temp.start('Gu') ->> 'call_id') is not null, 'Guam (671) rings (EN353)');
reset role;
-- Fix round 2, I-2 (a): the number is checked again when the call connects (the person pressed 1, or the browser leg): a contact whose
-- phone was changed to a refused one meanwhile is not dialled, and the call stays as it was
create temp table ringing as select id from calls where status = 'ringing_agent' order by id desc limit 1;
update contacts set phone = '+18765550111' where first_name = 'Gu';
select is(public.call_connect((select id from clients), (select id from ringing), 'CA' || repeat('1', 32)), null, 'a phone changed to 876 while the cell rang: connect dials nothing');
select is((select status from calls where id = (select id from ringing)), 'ringing_agent', 'and the call is not moved to connecting');
update contacts set phone = '+16715550111' where first_name = 'Gu';
select is(public.call_connect((select id from clients), (select id from ringing), 'CA' || repeat('1', 32)) ->> 'to', '+16715550111', 'the same call with a number calls go to: dialled');

-- Fix round 2, I-2 (b): the person's own cell is the first leg Twilio rings: a saved cell the list refuses is refused at Call (CL011)
update calls set status = 'ended', created_at = now() - interval '2 minutes';
update user_call_settings set cell_e164 = '+19005550190';
create temp table before_cell as select count(*) as n from calls;
select throws_ok($$select pg_temp.start('Us')$$, 'CL011', null, 'a premium (900) cell: refused');
reset role;
select is((select count(*) from calls), (select n from before_cell), 'and nothing is written');

select is(
  (select array_agg(r.rolname::text order by r.rolname::text) from pg_roles r
    where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.rolname, 'public.call_start(bigint, bigint, bigint, text, boolean, text, text)', 'execute')),
  array['authenticated'], 'call_start: members, never anon (its grants restated)');
select is((select count(*)::int from pg_proc where proname = 'call_start'), 1, 'one call_start, no overload');
select is(
  (select array_agg(r.rolname::text order by r.rolname::text) from pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.rolname, 'public.call_connect(bigint, bigint, text)', 'execute')),
  array['service_role'], 'call_connect: the service role only (its grants restated)');
select is((select count(*)::int from pg_proc where proname = 'call_connect'), 1, 'one call_connect, no overload');

select * from finish();
rollback;
