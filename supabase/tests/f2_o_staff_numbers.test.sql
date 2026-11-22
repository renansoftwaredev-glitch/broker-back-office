begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); users added later get theirs from this trigger.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(48);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-O (Rulings EN963, EN964): a number given to one team member or shared (phone_numbers.member_user_id, set by owners and admins
-- through phone_number_member_set, audited, cleared when the member no longer reaches the client); who a call to it rings first
-- (call_number_member); the shared Messaging Service flag; and the stored settings of a number moved from GoHighLevel to the CRM.
-- Fixtures (superuser; rolled back): agency 1 with owner m, admin d, staff s (assigned to A) and staff t (assigned to B); clients A and
-- B; agency 2 with owner m2 (client C).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'owner@c.example'),
  ('33333333-3333-3333-3333-333333333333', 'admin@a.example'), ('44444444-4444-4444-4444-444444444444', 'staff@a.example'),
  ('55555555-5555-5555-5555-555555555555', 'staff-b@a.example');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name) select a.id, v.c from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('A', '44444444-4444-4444-4444-444444444444'), ('B', '55555555-5555-5555-5555-555555555555')) v (n, u) on v.n = c.name;
insert into phone_numbers (client_id, provider, e164, provider_ref)
  select c.id, 'twilio', v.e, 'PN' || md5(v.e) from clients c join (values ('A', '+13125550101'), ('A', '+13125550102'), ('C', '+13125550103')) v (n, e) on v.n = c.name;

create temp table fx as select
  '11111111-1111-1111-1111-111111111111'::uuid m, '22222222-2222-2222-2222-222222222222'::uuid m2, '33333333-3333-3333-3333-333333333333'::uuid d,
  '44444444-4444-4444-4444-444444444444'::uuid s, '55555555-5555-5555-5555-555555555555'::uuid t,
  (select id from clients where name = 'A') a, (select id from clients where name = 'B') b, (select id from clients where name = 'C') c,
  (select id from phone_numbers where e164 = '+13125550101') a1, (select id from phone_numbers where e164 = '+13125550102') a2,
  (select id from phone_numbers where e164 = '+13125550103') c1;
grant select on fx to authenticated;

create function pg_temp.member_as(p_user uuid, p_number bigint, p_member uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  set local role authenticated;
  perform public.phone_number_member_set(p_number, p_member);
end;
$$;
grant execute on function pg_temp.member_as(uuid, bigint, uuid, text) to authenticated;
create function pg_temp.given(p_number bigint) returns uuid language sql as $$ select n.member_user_id from phone_numbers n where n.id = p_number $$;

-- ---------------------------------------------------------------- the column and who may set it

select has_column('public', 'phone_numbers', 'member_user_id', 'a number may be given to a team member');
select is((select given from (select pg_temp.given(a1) given from fx) x), null, 'a number is shared until it is given');
select throws_ok($$update phone_numbers set member_user_id = '99999999-9999-9999-9999-999999999999' where id = (select a1 from fx)$$, '23503', null,
  'nobody who is not a user can hold a number (the foreign key to auth.users)');
select lives_ok($$select pg_temp.member_as((select m from fx), (select a1 from fx), (select s from fx))$$, 'the owner gives a number to staff assigned to the client');
reset role;
select is(pg_temp.given((select a1 from fx)), (select s from fx), 'it is theirs now');
select is((select count(*)::int from audit_log l where l.action = 'messaging.number_member_set' and l.object_id = (select a1 from fx)::text
           and l.actor_user_id = (select m from fx) and l.after = jsonb_build_object('member_user_id', (select s from fx))), 1, 'audited once, with the ids');
select lives_ok($$select pg_temp.member_as((select m from fx), (select a1 from fx), (select s from fx))$$, 'giving it again changes nothing');
reset role;
select is((select count(*)::int from audit_log l where l.action = 'messaging.number_member_set' and l.object_id = (select a1 from fx)::text), 1,
  'no second audit row for no change');
select lives_ok($$select pg_temp.member_as((select d from fx), (select a2 from fx), (select d from fx))$$, 'an admin gives a number to themself');
reset role;
select is(pg_temp.given((select a2 from fx)), (select d from fx), 'the admin''s number');
select throws_ok($$select pg_temp.member_as((select s from fx), (select a2 from fx), (select s from fx))$$, 'CR007', 'Only owners and admins can do this.',
  'staff cannot give a number, not even to themselves');
reset role;
select throws_ok($$select pg_temp.member_as((select m from fx), (select a2 from fx), (select t from fx))$$, 'PN005', null,
  'staff not assigned to this client cannot be given its number');
reset role;
select throws_ok($$select pg_temp.member_as((select m from fx), (select a2 from fx), (select m2 from fx))$$, 'PN005', null,
  'nor the owner of another agency');
reset role;
select throws_ok($$select pg_temp.member_as((select m from fx), (select a2 from fx), '99999999-9999-9999-9999-999999999999')$$, 'PN005', null,
  'nor someone who is not a user');
reset role;
select is(pg_temp.given((select a2 from fx)), (select d from fx), 'a refusal changes nothing');
select throws_ok($$select pg_temp.member_as((select m from fx), (select c1 from fx), (select m from fx))$$, 'PN001', null,
  'another agency''s number reads as not found');
reset role;
select throws_ok($$select pg_temp.member_as((select m from fx), (select a2 from fx), (select m from fx), 'aal1')$$, 'PN001', null,
  'without MFA the number is not reached');
reset role;
select lives_ok($$select pg_temp.member_as((select m from fx), (select a2 from fx), null)$$, 'the owner makes a number shared again');
reset role;
select is(pg_temp.given((select a2 from fx)), null, 'shared');
select is((select l.after from audit_log l where l.action = 'messaging.number_member_set' and l.object_id = (select a2 from fx)::text order by l.id desc limit 1),
  jsonb_build_object('member_user_id', null), 'the audit says shared');
select throws_ok($$set local role authenticated; update phone_numbers set member_user_id = null$$, '42501', null,
  'members never write the column directly');
reset role;
select ok(not has_function_privilege('anon', 'public.phone_number_member_set(bigint, uuid)', 'execute')
          and not has_function_privilege('service_role', 'public.phone_number_member_set(bigint, uuid)', 'execute')
          and has_function_privilege('authenticated', 'public.phone_number_member_set(bigint, uuid)', 'execute'), 'members call it; anon and the service role do not');

-- ---------------------------------------------------------------- cleared when they no longer reach the client

select lives_ok($$select pg_temp.member_as((select m from fx), (select a2 from fx), (select d from fx))$$, 'the admin''s number again');
reset role;
-- an admin moved to staff keeps reaching A only through an assignment: set_member_role deletes nothing for A, so A's number goes shared
update agency_members set role = 'staff' where user_id = (select d from fx);
set constraints all immediate;
select is(pg_temp.given((select a2 from fx)), null, 'an admin made staff with no assignment to the client: the number is shared');
set constraints all deferred;
update agency_members set role = 'admin' where user_id = (select d from fx);
select lives_ok($$select pg_temp.member_as((select m from fx), (select a2 from fx), (select d from fx))$$, 'given to the admin again');
reset role;
-- a role change that deletes the assignments first and sets the new role after (as set_member_role does) is judged at the end
delete from client_assignments where user_id = (select s from fx);
update agency_members set role = 'admin' where user_id = (select s from fx);
set constraints all immediate;
select is(pg_temp.given((select a1 from fx)), (select s from fx), 'staff made admin (assignments gone, role after): still theirs');
set constraints all deferred;
update agency_members set role = 'staff' where user_id = (select s from fx);
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, (select s from fx) from clients c where c.name = 'A';
set constraints all immediate;
select is(pg_temp.given((select a1 from fx)), (select s from fx), 'back to staff with the assignment: still theirs');
set constraints all deferred;
delete from client_assignments where user_id = (select s from fx) and client_id = (select a from fx);
set constraints all immediate;
select is(pg_temp.given((select a1 from fx)), null, 'their assignment to the client went: shared');
set constraints all deferred;
delete from agency_members where user_id = (select d from fx);
set constraints all immediate;
select is(pg_temp.given((select a2 from fx)), null, 'they left the agency: shared');
set constraints all deferred;
select ok((select count(*) from pg_trigger t where t.tgname = 'phone_numbers_member_left' and t.tgdeferrable and t.tginitdeferred) = 2,
  'both clearing triggers run at the end of the transaction');

-- ---------------------------------------------------------------- who a call to the number rings first

update phone_numbers set member_user_id = (select m from fx) where id = (select a1 from fx);
select is(call_number_member((select a from fx), (select a1 from fx)), null, 'no My calls settings: nobody rings first');
insert into user_call_settings (user_id, mode, cell_e164) values ((select m from fx), 'phone', '+13125550190');
select is(call_number_member((select a from fx), (select a1 from fx)),
  jsonb_build_object('user_id', (select m from fx), 'browser', false, 'cell', '+13125550190'), 'mode phone: their cell');
update user_call_settings set mode = 'browser' where user_id = (select m from fx);
select is(call_number_member((select a from fx), (select a1 from fx)),
  jsonb_build_object('user_id', (select m from fx), 'browser', true, 'cell', null), 'mode browser: their browser only');
update user_call_settings set mode = 'both' where user_id = (select m from fx);
select is(call_number_member((select a from fx), (select a1 from fx)),
  jsonb_build_object('user_id', (select m from fx), 'browser', true, 'cell', '+13125550190'), 'mode both: browser and cell');
update user_call_settings set cell_e164 = '+19005550190' where user_id = (select m from fx); -- a premium number: never called
select is(call_number_member((select a from fx), (select a1 from fx)) ->> 'cell', null, 'a cell the call rule refuses is not rung');
select is(call_number_member((select a from fx), (select a2 from fx)), null, 'a shared number rings nobody first');
select is(call_number_member((select b from fx), (select a1 from fx)), null, 'another client''s id finds nothing');
select ok(not has_function_privilege('authenticated', 'public.call_number_member(bigint, bigint)', 'execute')
          and has_function_privilege('service_role', 'public.call_number_member(bigint, bigint)', 'execute'), 'the voice route''s only (service role)');

-- ---------------------------------------------------------------- the shared service and a moved number's stored settings

select is((select column_default from information_schema.columns where table_name = 'messaging_settings' and column_name = 'twilio_service_shared'), 'false',
  'a client uses the CRM''s own Messaging Service unless it chooses a shared one');
select ok(twilio_number_move_save((select a from fx), 'PN' || repeat('a', 32), '+13125550104', '{"sms_url": "https://ghl.example/sms"}', null, (select m from fx)),
  'a move is stored');
select ok(not twilio_number_move_save((select a from fx), 'PN' || repeat('a', 32), '+13125550104', '{"sms_url": "https://crm.example/sms"}', 'MG' || repeat('8', 32), (select m from fx)),
  'a second save of the same number stores nothing');
select is(twilio_number_moves_of((select a from fx)),
  jsonb_build_array(jsonb_build_object('provider_ref', 'PN' || repeat('a', 32), 'e164', '+13125550104', 'before', '{"sms_url": "https://ghl.example/sms"}'::jsonb, 'added', false, 'service_sid', null, 'repointed', false)),
  'the first settings are kept, exactly');
select is(twilio_number_moves_of((select b from fx)), '[]'::jsonb, 'another client sees none');
select throws_ok($$select twilio_number_move_save((select a from fx), 'PN123', '+13125550104', '{}', null, null)$$, '23514', null, 'only a number''s own id');
select is((select count(*)::int from audit_log l where l.action = 'messaging.number_moved' and l.client_id = (select a from fx)), 1, 'the move is audited once');
select ok(twilio_number_move_drop((select a from fx), 'PN' || repeat('a', 32), (select m from fx)) and not twilio_number_move_drop((select a from fx), 'PN' || repeat('a', 32), null),
  'moving back drops it once');
select is((select count(*)::int from audit_log l where l.action = 'messaging.number_moved_back' and l.client_id = (select a from fx)), 1, 'moving back is audited');
select ok(not has_function_privilege('authenticated', 'public.twilio_number_move_save(bigint, text, text, jsonb, text, uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.twilio_number_moves_of(bigint)', 'execute')
          and not has_function_privilege('authenticated', 'public.twilio_number_move_drop(bigint, text, uuid)', 'execute')
          and has_function_privilege('service_role', 'public.twilio_number_moves_of(bigint)', 'execute'), 'service role only');

select * from finish();
rollback;
