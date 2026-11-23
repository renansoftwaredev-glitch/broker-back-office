begin;
create extension if not exists pgtap with schema extensions;
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(24);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- F2-O fix round 1 (review task-f2-o-review.md, Rulings EN963, EN964): a trashed client's numbers keep their member until that member no
-- longer reaches the client itself (m2); who a text to a number reaches (m2); a moved number's stored service and its re-pointed mark, with
-- audits by the Twilio number (I3, m9, m7e); nobody but the definers reads the stored moves (m8); Disconnect forgets a shared service (m1);
-- the health check names a moved number something pointed elsewhere, and clears it once it points here again (m7e).
-- Fixtures (superuser; rolled back): agency 1 with owner m and staff s (assigned to A and to B, B in Deleted).
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('44444444-4444-4444-4444-444444444444', 'staff@a.example');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name) select a.id, v.c from agencies a, (values ('A'), ('B')) v (c);
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c;
insert into phone_numbers (client_id, provider, e164, provider_ref, member_user_id)
  select c.id, 'twilio', v.e, 'PN' || md5(v.e), '44444444-4444-4444-4444-444444444444'::uuid
  from clients c join (values ('A', '+13125550101'), ('B', '+13125550102')) v (n, e) on v.n = c.name;
update clients set deleted_at = now() where name = 'B';

create temp table fx as select
  '11111111-1111-1111-1111-111111111111'::uuid m, '44444444-4444-4444-4444-444444444444'::uuid s,
  (select id from clients where name = 'A') a, (select id from clients where name = 'B') b,
  (select id from phone_numbers where e164 = '+13125550101') a1, (select id from phone_numbers where e164 = '+13125550102') b1;
create function pg_temp.given(p_number bigint) returns uuid language sql as $$ select n.member_user_id from phone_numbers n where n.id = p_number $$;

-- ---------------------------------------------------------------- m2: a trashed client is judged by its own reach, not left out of it

delete from client_assignments where user_id = (select s from fx) and client_id = (select a from fx);
set constraints all immediate;
select is(pg_temp.given((select a1 from fx)), null, 'their assignment to A went: A''s number is shared');
select is(pg_temp.given((select b1 from fx)), (select s from fx), 'B is only in Deleted and still theirs: its number stays theirs');
set constraints all deferred;
delete from client_assignments where user_id = (select s from fx) and client_id = (select b from fx);
set constraints all immediate;
select is(pg_temp.given((select b1 from fx)), null, 'their assignment to B went too: B''s number is shared');
set constraints all deferred;

-- who a text to a number reaches: its member while they reach the client
update clients set deleted_at = null where name = 'B';
update phone_numbers set member_user_id = (select m from fx) where id = (select a1 from fx);
select is(sms_number_member((select a from fx), '+13125550101'), (select m from fx), 'the owner''s number reaches the owner');
select is(sms_number_member((select a from fx), '+13125550199'), null, 'no such number: nobody');
select is(sms_number_member((select b from fx), '+13125550101'), null, 'another client''s number: nobody');
update phone_numbers set member_user_id = (select s from fx) where id = (select a1 from fx); -- the superuser's write: staff no longer reaches A
select is(sms_number_member((select a from fx), '+13125550101'), null, 'a member who no longer reaches the client: nobody');
select ok(not has_function_privilege('authenticated', 'public.sms_number_member(bigint, text)', 'execute')
          and has_function_privilege('service_role', 'public.sms_number_member(bigint, text)', 'execute'), 'the inbound route''s only');

-- ---------------------------------------------------------------- I3, m9, m7e: a move's stored service, its re-pointed mark, its audits

select ok(twilio_number_move_save((select a from fx), 'PN' || repeat('a', 32), '+13125550104', '{"sms_url": "https://ghl.example/sms"}', 'MG' || repeat('9', 32), (select m from fx)),
  'a move the CRM added to a service is stored with that service');
select ok(twilio_number_move_save((select a from fx), 'PN' || repeat('b', 32), '+13125550105', '{"sms_url": "https://ghl.example/sms"}', null, (select m from fx)),
  'and one that was on it already, with none');
select is(twilio_number_moves_of((select a from fx)) -> 0,
  jsonb_build_object('provider_ref', 'PN' || repeat('a', 32), 'e164', '+13125550104', 'before', '{"sms_url": "https://ghl.example/sms"}'::jsonb, 'added', true,
                     'service_sid', 'MG' || repeat('9', 32), 'repointed', false), 'the service it joined is kept');
select is(twilio_number_moves_of((select a from fx)) -> 1 ->> 'added', 'false', 'none: it was not added');
select throws_ok($$select twilio_number_move_save((select a from fx), 'PN' || repeat('c', 32), '+13125550106', '{}', 'MG123', null)$$, '23514', null, 'only a service''s own id');
select is((select count(*)::int from audit_log l where l.action = 'messaging.number_moved' and l.object_type = 'twilio_number' and l.object_id = 'PN' || repeat('a', 32)), 1,
  'a move is audited by the Twilio number it moved (its phone_numbers row is made after and goes before it)');
select ok(twilio_number_move_checked((select a from fx), 'PN' || repeat('a', 32), false), 'the daily check found it pointed elsewhere');
select is(twilio_number_moves_of((select a from fx)) -> 0 ->> 'repointed', 'true', 'it is marked');
select ok(not has_table_privilege('authenticated', 'private.twilio_number_moves', 'select') and not has_table_privilege('service_role', 'private.twilio_number_moves', 'select')
          and not has_table_privilege('anon', 'private.twilio_number_moves', 'select'), 'nobody but the definers reads the stored moves');

-- the health check names it, with what to do, and clears it once the number points here again
select private.health_check();
select is((select count(*)::int from health_problems h where h.key = 'twilio_number_repointed:' || (select a from fx) || '.PN' || repeat('a', 32) and h.resolved_at is null), 1,
  'Health names a moved number something pointed elsewhere');
select ok((select h.words from health_problems h where h.key like 'twilio_number_repointed:%' and h.resolved_at is null) like '+13125550104 on A no longer gets its texts here%',
  'in words, with the client');
select ok(twilio_number_move_checked((select a from fx), 'PN' || repeat('a', 32), true), 'the next check finds it pointed here again');
select private.health_check();
select is((select count(*)::int from health_problems h where h.key like 'twilio_number_repointed:%' and h.resolved_at is null), 0, 'and Health clears it');
select twilio_number_move_drop((select a from fx), 'PN' || repeat('a', 32), (select m from fx));
select is((select count(*)::int from audit_log l where l.action = 'messaging.number_moved_back' and l.object_type = 'twilio_number' and l.object_id = 'PN' || repeat('a', 32)), 1,
  'moving back is audited the same way (a statement of its own: the drop''s audit row is not seen inside its own statement)');

-- ---------------------------------------------------------------- m1: Disconnect forgets the shared service

insert into messaging_settings (client_id, twilio_account_sid, messaging_service_sid, twilio_service_shared)
  select a, 'AC' || repeat('a', 32), 'MG' || repeat('9', 32), true from fx;
insert into connections (client_id, provider, status, account_ref) select a, 'twilio', 'connected', 'AC' || repeat('a', 32) from fx;
delete from connections where client_id = (select a from fx) and provider = 'twilio';
select is((select row(s.twilio_account_sid, s.messaging_service_sid, s.twilio_service_shared)::text from messaging_settings s where s.client_id = (select a from fx)),
  row(null::text, null::text, false)::text, 'Disconnect clears the account, the service and that it was shared');
select ok(not has_function_privilege('authenticated', 'public.twilio_number_move_checked(bigint, text, boolean)', 'execute'), 'the check''s mark is the service role''s');

select * from finish();
rollback;
