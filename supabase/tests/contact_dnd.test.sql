begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(65);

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

-- Do not disturb per contact and channel (engine Task 28b, rulings EN127 and EN128): the table and who reads it, contact_dnd_set (any
-- member with access, audited), contact_dnd_auto (the service role: the unsubscribe link, the GHL import, a workflow), STOP and 21610
-- turning texts on, START turning the STOP's row off, and the send gate's DND block. DND never changes consents or suppressions.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- M = owner of agency 1 (client A)   S = staff of agency 1, assigned to A   O = outsider   M2 = owner of agency 2 (client C)
-- kA and kB: contacts of A with the same number; kE: A's, another number; kC: C's.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, phone, email)
  select c.id, v.f, v.p, v.e from clients c
  join (values ('A', 'kA', '+13125550111', 'ka@example.test'), ('A', 'kB', '+13125550111', null), ('A', 'kE', '+13125550122', 'ke@example.test'),
               ('C', 'kC', '+13125550111', 'kc@example.test')) v (n, f, p, e) on v.n = c.name;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from contacts where first_name = 'kA') as ka, (select id from contacts where first_name = 'kB') as kb,
       (select id from contacts where first_name = 'kE') as ke, (select id from contacts where first_name = 'kC') as kc;
grant select on fx to authenticated, service_role;
insert into contact_dnd (client_id, contact_id, channel, source) select c, kc, 'voice', 'manual' from fx;

-- the contact's rows as "channel:source", by channel
create function pg_temp.dnd(p_contact bigint) returns text language sql as $$
  select coalesce(string_agg(channel || ':' || source, ',' order by channel), '') from public.contact_dnd where contact_id = p_contact;
$$;
-- the gate's reason (or 'send') and fallback for a customer message now
create function pg_temp.gate(p_contact bigint, p_channel text, p_purpose text) returns text language sql as $$
  select coalesce(g ->> 'reason', g ->> 'decision') || coalesce('/' || (g ->> 'fallback'), '')
  from (select private.send_gate((select a from fx), p_contact, p_channel, p_purpose, null, null, null, false, now()) as g) q;
$$;
grant execute on function pg_temp.dnd(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- the table

select throws_ok($$insert into contact_dnd (client_id, contact_id, channel, source) select c, kc, 'voice', 'ghl' from fx$$, '23505', null,
  'one row per contact and channel');
select throws_ok($$insert into contact_dnd (client_id, contact_id, channel, source) select c, kc, 'fax', 'manual' from fx$$, '23514', null,
  'the channel is texts, email or calls');
select throws_ok($$insert into contact_dnd (client_id, contact_id, channel, source) select c, kc, 'sms', 'unsubscribe_link' from fx$$, '23514', null,
  'the source is one of the known five: an email unsubscribe is a consent, never a switch (EN129)');
select throws_ok($$insert into contact_dnd (client_id, contact_id, channel, source) select a, kc, 'sms', 'manual' from fx$$, '23503', null,
  'a row''s contact is of its own client');
select is((select count(*) from pg_indexes where schemaname = 'public' and tablename = 'contact_dnd' and indexdef like '%(set_by)%'), 1::bigint,
  'set_by has an index');

-- ---------------------------------------------------------------- members: read only, write through contact_dnd_set

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select lives_ok($$select contact_dnd_set((select ka from fx), array['sms', 'email'], true)$$, 'staff with access turn texts and email on');
select is(pg_temp.dnd((select ka from fx)), 'email:manual,sms:manual', 'as the staff member''s own (manual)');
select is((select count(*) from contact_dnd where set_by = '44444444-4444-4444-4444-444444444444'), 2::bigint, 'naming who did it');
select is((select count(*) from contact_dnd), 2::bigint, 'staff read their client''s rows only');
select throws_ok($$insert into contact_dnd (client_id, contact_id, channel, source) select a, ka, 'voice', 'manual' from fx$$, '42501', null,
  'a member cannot insert a row directly');
select throws_ok($$delete from contact_dnd$$, '42501', null, 'nor delete one');
select throws_ok($$update contact_dnd set source = 'manual'$$, '42501', null, 'nor change one');
select lives_ok($$select contact_dnd_set((select ka from fx), array['sms'], true)$$, 'turning on what is on already');
select throws_ok($$select contact_dnd_set((select ka from fx), array['fax'], true)$$, '22023', null, 'an unknown channel is refused');
select throws_ok($$select contact_dnd_set((select ka from fx), array[]::text[], true)$$, '22023', null, 'so is no channel');
select throws_ok($$select contact_dnd_set((select kc from fx), array['sms'], true)$$, '42501', null, 'staff cannot reach another agency''s contact');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1"}';
select throws_ok($$select contact_dnd_set((select ka from fx), array['voice'], true)$$, '42501', null, 'without MFA nothing changes');
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
select is((select count(*) from contact_dnd), 0::bigint, 'an outsider reads no row');
select throws_ok($$select contact_dnd_set((select ka from fx), array['voice'], true)$$, '42501', null, 'and turns nothing on');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select string_agg(channel, ',') from contact_dnd), 'voice', 'the other agency''s owner reads only its own client''s rows');
select throws_ok($$select contact_dnd_set((select ka from fx), array['voice'], false)$$, '42501', null, 'and changes nothing of client A');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select contact_dnd_set((select ka from fx), array['email'], false)$$, 'the owner turns email off');
reset role;

select is(pg_temp.dnd((select ka from fx)), 'sms:manual', 'only the email row is gone');
select is((select array_agg(row(action, object_type, object_id = (select ka from fx)::text, before, after, actor_user_id)::text order by id)
           from audit_log where action like 'contact.dnd%'),
  array['(contact.dnd_on,contact,t,,"{""source"": ""manual"", ""channel"": ""email""}",44444444-4444-4444-4444-444444444444)',
        '(contact.dnd_on,contact,t,,"{""source"": ""manual"", ""channel"": ""sms""}",44444444-4444-4444-4444-444444444444)',
        '(contact.dnd_off,contact,t,"{""source"": ""manual"", ""channel"": ""email""}",,11111111-1111-1111-1111-111111111111)'],
  'each change is audited once, with the channel and the source only (turning on what is on adds nothing)');

-- ---------------------------------------------------------------- the gate

select is(pg_temp.gate((select ka from fx), 'sms', 'transactional'), 'DND/email', 'a text to a contact with texts off is blocked with DND');
select is(pg_temp.gate((select ka from fx), 'email', 'transactional'), 'send', 'the texts switch does not block email');
select lives_ok($$select contact_dnd_auto((select a from fx), (select ke from fx), array['email'], true, 'ghl')$$, 'the GHL import turns email on');
select is(pg_temp.dnd((select ke from fx)), 'email:ghl', 'as the import''s');
select is(pg_temp.gate((select ke from fx), 'email', 'marketing'), 'DND/none', 'an email to a contact with email off is blocked, and the run goes on');
select is(pg_temp.gate((select ke from fx), 'email', 'transactional'), 'DND/none', 'transactional email too');
select is(pg_temp.gate((select ke from fx), 'email', 'internal'), 'GATE_ERROR', 'internal messages never meet the gate (staff notices skip it)');

-- ---------------------------------------------------------------- STOP, 21610 and START (EN130: a STOP never takes over a row)

select ok(sms_opt_out((select a from fx), '+13125550111', 'stop'), 'a STOP from the shared number');
select is(pg_temp.dnd((select ka from fx)) || '|' || pg_temp.dnd((select kb from fx)), 'sms:manual|sms:sms_stop',
  'turns texts on as theirs where nothing is on; a member''s switch keeps its source (EN130)');
select is((select set_by from contact_dnd where contact_id = (select kb from fx)), null, 'the STOP''s row is set by nobody on the team');
select is(pg_temp.dnd((select kc from fx)), 'voice:manual', 'another client''s contact with that number is untouched');
select ok(sms_opt_out((select a from fx), '+13125550122', '21610'), 'a carrier opt-out (21610)');
select is(pg_temp.dnd((select ke from fx)), 'email:ghl,sms:carrier_opt_out', 'turns texts on as the carrier''s');

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select is((select row(source, stopped_at > now() - interval '1 minute')::text from contact_texts_stopped((select ka from fx))), '(sms_stop,t)',
  'staff read that the contact''s number texted STOP, and when (the card''s note)');
select is((select source from contact_texts_stopped((select ke from fx))), 'carrier_opt_out', 'or that their carrier reported an opt-out');
select lives_ok($$select contact_dnd_set((select kb from fx), array['sms', 'email', 'voice'], true)$$, 'staff turn all channels on for kB');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1"}';
select throws_ok($$select * from contact_texts_stopped((select ka from fx))$$, '42501', null, 'not without MFA');
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
select throws_ok($$select * from contact_texts_stopped((select ka from fx))$$, '42501', null, 'nor for an outsider');
reset role;
select is(pg_temp.dnd((select kb from fx)), 'email:manual,sms:sms_stop,voice:manual', 'the STOP''s row keeps its source');

insert into contacts (client_id, first_name, phone) select a, 'kN', '+13125550111' from fx;
insert into contact_dnd (client_id, contact_id, channel, source) select client_id, id, 'sms', 'manual' from contacts where first_name = 'kN';
select ok(sms_opt_in((select a from fx), '+13125550111'), 'START from the shared number');
select is(pg_temp.dnd((select ka from fx)) || '|' || pg_temp.dnd((select kb from fx)), 'sms:manual|email:manual,voice:manual',
  'turns off the texts rows the STOP set; the member''s switch from before the STOP is still on, as theirs (EN130)');
select is(pg_temp.dnd((select id from contacts where first_name = 'kN')), 'sms:manual', 'never a row a person set');
set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select is((select count(*) from contact_texts_stopped((select ka from fx))), 0::bigint, 'after START no STOP is in force');
reset role;

-- ---------------------------------------------------------------- EN128 and M2: an opt-out's row goes off only when confirmed

update private.sms_suppressions set stopped_at = now() - interval '1 day' where client_id = (select a from fx);
select ok(sms_opt_out((select a from fx), '+13125550111', 'stop'), 'they text STOP again');
select ok((select stopped_at > now() - interval '1 minute' from private.sms_suppressions
           where client_id = (select a from fx) and phone_sha256 = private.phone_hash('+13125550111')), 'a STOP after a START is dated now');
select is(pg_temp.dnd((select kb from fx)), 'email:manual,sms:sms_stop,voice:manual', 'kB''s texts are on again as theirs');
set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select contact_dnd_set((select kb from fx), array['sms'], false)$$, 'CR037', null,
  'turning off a STOP''s row needs the confirm (a STOP that came after the page loaded too)');
select throws_ok($$select contact_dnd_set((select kb from fx), array['sms', 'email', 'voice'], false)$$, 'CR037', null, 'so does all channels');
select lives_ok($$select contact_dnd_set((select ka from fx), array['sms'], false)$$, 'a member''s own switch goes off with no question');
select lives_ok($$select contact_dnd_set((select kb from fx), array['sms'], false, true)$$, 'staff may turn off a STOP''s row once confirmed');
reset role;
select is(pg_temp.dnd((select kb from fx)), 'email:manual,voice:manual', 'only that row is gone (the refused calls removed nothing)');
select is((select row(before, actor_user_id)::text from audit_log where action = 'contact.dnd_off' order by id desc limit 1),
  '("{""source"": ""sms_stop"", ""channel"": ""sms""}",44444444-4444-4444-4444-444444444444)', 'the audit names the source removed and who');
select is((select count(*) from private.sms_suppressions where client_id = (select a from fx) and lifted_at is null and source = 'stop'), 1::bigint,
  'the suppression stays');
select is(pg_temp.gate((select kb from fx), 'sms', 'transactional'), 'OPTED_OUT/email', 'so texts stay blocked by the opt-out until START');

-- ---------------------------------------------------------------- contact_dnd_auto: the import and workflows only

set local role service_role;
select throws_ok($$select contact_dnd_auto((select a from fx), (select ka from fx), array['email'], true, 'unsubscribe_link')$$, '22023', null,
  'the unsubscribe link never turns a switch on (EN129)');
select is(contact_dnd_auto((select a from fx), (select ke from fx), array['sms', 'voice'], false, 'workflow'), '[{"source": "carrier_opt_out", "channel": "sms"}]'::jsonb,
  'a workflow may turn an opt-out''s row off, and names the source it removed');
select throws_ok($$select contact_dnd_auto((select a from fx), (select ka from fx), array['email'], true, 'sms_stop')$$, '22023', null,
  'only the import and workflows use it');
reset role;
select is((select row(before, actor_user_id)::text from audit_log where action = 'contact.dnd_off' order by id desc limit 1),
  '("{""source"": ""carrier_opt_out"", ""channel"": ""sms""}",)', 'a workflow''s change is audited with no person');

-- ---------------------------------------------------------------- functions and cascade

select is((select array_agg(row(p.proname, p.prosecdef, pg_get_userbyid(p.proowner), p.proconfig = array['search_path=""'])::text order by p.proname)
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('contact_dnd_set', 'contact_dnd_auto', 'contact_texts_stopped')),
  array['(contact_dnd_auto,t,postgres,t)', '(contact_dnd_set,t,postgres,t)', '(contact_texts_stopped,t,postgres,t)'],
  'all three are postgres-owned definers with an empty search path (one of each name)');
select is(array[has_function_privilege('authenticated', 'public.contact_dnd_set(bigint, text[], boolean, boolean)', 'execute'),
                has_function_privilege('anon', 'public.contact_dnd_set(bigint, text[], boolean, boolean)', 'execute'),
                has_function_privilege('authenticated', 'public.contact_texts_stopped(bigint)', 'execute'),
                has_function_privilege('anon', 'public.contact_texts_stopped(bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.contact_dnd_auto(bigint, bigint, text[], boolean, text)', 'execute'),
                has_function_privilege('service_role', 'public.contact_dnd_auto(bigint, bigint, text[], boolean, text)', 'execute')],
  array[true, false, true, false, false, true], 'members set the switches and read the STOP note; only the service role sets them for the import and workflows');
delete from contacts where id = (select kb from fx);
select is(pg_temp.dnd((select kb from fx)), '', 'a deleted contact''s rows go with it');

select * from finish();
rollback;
