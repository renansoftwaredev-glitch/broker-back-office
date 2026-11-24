begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(53);

-- Self-contained: every agency deleted inside this file's transaction (own_agency_id goes null with it), put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Carries sweep 1 (EN1023), the database half: C594 (the 3-argument issue functions are gone), C598 (a paid booking made between the
-- SEC-1 push and its deploy keeps its old-style pay link), C597 (Make a new link also re-keys an Authorize.net /pay/ link), C611 (owners
-- are alerted, with a task, when a member without the money grant changes the email or phone of a contact on our own funding client) and
-- C603 (a stored account number changes only after a recorded call-back to the contact's number on file).
-- Fix round 1 (EN1024): the call-back goes to a known number (not changed in 30 days or since the account number was saved) and carries the
-- new account's last four; C611 writes an audit row, names the actor by login email and folds tasks and alerts past 3 an hour; C598's
-- window ends at a fixed time (private.link_keys_since.until).
-- Fixtures (superuser; rolled back): agency O (ours: owner W, staff S without the money grant, staff M with it), F funding and A hvac;
-- agency X (outside: staff E) with G funding. Fay and Nora (no phone) on F, Ana on A, Gil on G, and Bo, Cy, Di and Ed on F for the folds.
-- Sam's display name says he is an admin: the alerts name him by his login email.
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'wendy@agency.test', '{"full_name": "Wendy Owner"}'), ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'sam@agency.test', '{"full_name": "Ada Admin"}'),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'mo@agency.test', '{"full_name": "Mo Money"}'), ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'eve@agency.test', '{"full_name": "Eve Outside"}');
insert into agencies (name, is_demo) values ('O', false), ('X', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values ('O', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'owner'), ('O', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'staff'),
                                                           ('O', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'staff'), ('X', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'staff')) v (g, u, r) on v.g = a.name;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'O') where id;
insert into clients (agency_id, name, timezone, pack_key)
  select a.id, v.n, 'America/New_York', v.p from (values ('A', 'hvac', 'O'), ('F', 'funding', 'O'), ('G', 'funding', 'X')) v (n, p, g) join agencies a on a.name = v.g;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, m.user_id from clients c join agency_members m on m.agency_id = c.agency_id and m.role = 'staff';
insert into client_grants (client_id, user_id, kind) select id, 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'money' from clients where name = 'F';
insert into contacts (client_id, first_name, last_name, phone, email)
  select c.id, v.f, v.l, v.p, lower(v.f) || '@example.test' from clients c join (values ('F', 'Fay', 'Moss', '+12125550101'), ('F', 'Nora', 'Lee', null),
                                                                                       ('A', 'Ana', 'Ruiz', '+12125550102'), ('G', 'Gil', 'Park', '+12125550103'),
                                                                                       ('F', 'Bo', 'One', null), ('F', 'Cy', 'Two', null), ('F', 'Di', 'Three', null), ('F', 'Ed', 'Four', null)) v (c, f, l, p) on v.c = c.name;

create function pg_temp.c(p_name text) returns bigint language sql stable security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.k(p_first text) returns bigint language sql stable security definer as $$ select id from public.contacts where first_name = p_first $$;
create function pg_temp.as_member(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"aal2","role":"authenticated"}', p_user, p_user), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.signed_out() returns void language sql as $$
  select set_config('request.jwt.claims', '', true);
  select set_config('role', 'postgres', true);
$$;
grant execute on function pg_temp.c(text), pg_temp.k(text) to authenticated, service_role;
create function pg_temp.alerts() returns text language sql stable security definer as $$
  select string_agg(n.text, ' | ' order by n.id) from public.notifications n where n.user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
$$;

-- ---------------------------------------------------------------- C594: the 3-argument issue functions are gone

select hasnt_function('public', 'invoice_issue_token', array['bigint', 'bigint', 'bytea'], 'invoice_issue_token (3 arguments) is dropped');
select hasnt_function('public', 'estimate_issue_token', array['bigint', 'bigint', 'bytea'], 'estimate_issue_token (3 arguments) is dropped');

-- ---------------------------------------------------------------- C598: the booking pay link between the SEC-1 push and its deploy

create function pg_temp.appt(p_client text, p_at timestamptz) returns bigint language sql as $$
  insert into appointments (client_id, contact_id, title, starts_at, ends_at, created_at)
  select pg_temp.c(p_client), k.id, 'Visit', now() + interval '2 days', now() + interval '2 days 1 hour', p_at from contacts k where k.client_id = pg_temp.c(p_client)
  returning id;
$$;
-- 10.13's public booking page gave a paid booking its pay link before any change link: made after the migration, before the window's end,
-- it has neither a key nor a change link. Fix round 1 (security L2): the end is fixed (link_keys_since.until, the earliest invoice or
-- appointment key when the fix migration ran; null here, where none existed), never a key's time read at each open.
create temp table ap as
select pg_temp.appt('A', (select s.since + (now() - s.since) / 4 from private.link_keys_since s)) as win,
       pg_temp.appt('A', now()) as later, pg_temp.appt('A', now()) as keyed;
select link_key(pg_temp.c('A'), 'appointment', (select keyed from ap)); -- a key made now
select is(booking_pay_legacy(pg_temp.c('A'), (select win from ap)), false, 'with no end recorded (no key when the fix ran), nothing in the window opens');
update private.link_keys_since set until = since + (now() - since) / 2;
select is(booking_pay_legacy(pg_temp.c('A'), (select win from ap)), true, 'a paid booking made between the push and the deploy keeps its old-style pay link');
select is(booking_pay_legacy(pg_temp.c('F'), (select win from ap)), false, '... never for another client''s');
select is(booking_pay_legacy(pg_temp.c('A'), (select later from ap)), false, 'one made after the window''s end is refused, though it has no key');
select is(booking_pay_legacy(pg_temp.c('A'), (select keyed from ap)), false, 'and so is one with a key');
delete from private.appointment_link_keys;
select is(booking_pay_legacy(pg_temp.c('A'), (select later from ap)), false, 'deleting every key never moves the end later');

-- ---------------------------------------------------------------- C597: Make a new link re-keys the /pay/ link

create function pg_temp.anet(p_client text, p_ref text, p_status text) returns bigint language sql as $$
  insert into invoices (client_id, provider, provider_invoice_id, status, kind, total_cents, subtotal_cents, description, hosted_url, sent_at)
  values (pg_temp.c(p_client), 'authorize_net', p_ref, p_status, 'invoice', 1000, 1000, 'Tune-up', 'https://app.example.test/pay/old.x', now())
  returning id;
$$;
create temp table k1 as select anet_pay_key(pg_temp.c('A'), 'T0000000000000000011') as k; -- the link's key, made with the link
create temp table inv as
select pg_temp.anet('A', 'T0000000000000000011', 'open') as keyed, pg_temp.anet('A', 'T0000000000000000012', 'open') as old,
       pg_temp.anet('A', 'T0000000000000000013', 'void') as void;
insert into invoices (client_id, provider, status, kind, total_cents, subtotal_cents, description, sent_at)
  select pg_temp.c('A'), 'manual', 'open', 'invoice', 1000, 1000, 'Manual', now();
grant select on k1, inv to service_role;
set local role service_role;
select lives_ok($$select anet_pay_rekey(pg_temp.c('A'), (select keyed from inv), repeat('ab', 32), 'https://app.example.test/pay/new.y')$$, 'a sent Authorize.net invoice''s pay link is re-keyed');
reset role;
select is(anet_pay_open(pg_temp.c('A'), 'T0000000000000000011'), jsonb_build_object('key', repeat('ab', 32)), 'its /pay/ link now opens with the new key only');
select is((select hosted_url from invoices where id = (select keyed from inv)), 'https://app.example.test/pay/new.y', 'and its Pay button carries the new link');
set local role service_role;
select anet_pay_rekey(pg_temp.c('A'), (select old from inv), repeat('cd', 32), 'https://app.example.test/pay/new.z');
reset role;
select is(anet_pay_open(pg_temp.c('A'), 'T0000000000000000012'), jsonb_build_object('key', repeat('cd', 32)),
  'a link made before SEC-2 gets a key too, so its old-style link (the secret alone) stops');
set local role service_role;
select throws_ok($$select anet_pay_rekey(pg_temp.c('A'), (select id from invoices where description = 'Manual'), repeat('ab', 32), 'https://app.example.test/pay/n.n')$$, '22023', null,
  'never an invoice that is not on Authorize.net');
select throws_ok($$select anet_pay_rekey(pg_temp.c('F'), (select keyed from inv), repeat('ab', 32), 'https://app.example.test/pay/n.n')$$, '22023', null, 'nor another client''s');
select throws_ok($$select anet_pay_rekey(pg_temp.c('A'), (select void from inv), repeat('ab', 32), 'https://app.example.test/pay/n.n')$$, '22023', null, 'nor a void one');
select throws_ok($$select anet_pay_rekey(pg_temp.c('A'), (select keyed from inv), 'abc', 'https://app.example.test/pay/n.n')$$, '22023', null, 'the key is 32 bytes in hex');
reset role;
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.anet_pay_rekey(bigint, bigint, text, text)', 'execute'), ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  'anon:false,authenticated:false,service_role:true', 'anet_pay_rekey is the server''s (service role) only');

-- ---------------------------------------------------------------- C611: a member without the money grant changes a funding contact's address

select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
update contacts set email = 'sam-own@example.test' where id = pg_temp.k('Fay');
select pg_temp.signed_out();
select is(pg_temp.alerts(), 'sam@agency.test changed the email of Fay Moss', 'the owner is alerted, naming who by their login email, never the name they set');
select is((select link from notifications where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), '/clients/' || pg_temp.c('F') || '/contacts/' || pg_temp.k('Fay'), '... with a link to the contact');
select is((select assignee_user_id::text || ':' || contact_id || ':' || title || ':' || (done_at is null) from tasks where client_id = pg_temp.c('F')),
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:' || pg_temp.k('Fay') || ':Check the email change on Fay Moss (by sam@agency.test):true', '... and gets a task on the contact');
select is((select string_agg(actor_user_id || ':' || object_type || ':' || object_id || ':' || after::text || ':' || coalesce(before::text, '-'), ', ')
           from audit_log where action = 'contact.address_changed'),
  'cccccccc-cccc-cccc-cccc-cccccccccccc:contact:' || pg_temp.k('Fay') || ':{"field": "email"}:-', 'each change is in the audit log: who, which contact, which field, no address');
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
select throws_ok($$delete from audit_log where action = 'contact.address_changed'$$, '42501', null, 'which members cannot remove');
update contacts set phone = '+12125559999' where id = pg_temp.k('Fay');
update contacts set email = 'sam-2@example.test', phone = '+12125559998' where id = pg_temp.k('Fay');
select pg_temp.signed_out();
select is(pg_temp.alerts(), 'sam@agency.test changed the email of Fay Moss | sam@agency.test changed the phone of Fay Moss | sam@agency.test changed the email and phone of Fay Moss',
  'each change is its own alert: the phone, then both');
select is((select string_agg(text || coalesce(link, ''), ' ') ~ '(fay|sam-own|sam-2)@example\.test|555' from notifications), false,
  'no alert names the contact''s old or new address or number');
select is((select count(*)::int || ':' || min(title) || ':' || bool_and(done_at is null) from tasks where client_id = pg_temp.c('F')),
  '1:Check the email and phone change on Fay Moss (by sam@agency.test):true', 'one task per owner and contact, naming the newest change');
update tasks set done_at = now() where client_id = pg_temp.c('F');
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
update contacts set phone = '+12125559997' where id = pg_temp.k('Fay');
select pg_temp.signed_out();
select is((select (done_at is null)::text from tasks where client_id = pg_temp.c('F')), 'true', 'a finished task opens again on the next change');
create temp table before_quiet as select (select count(*) from notifications) as n, (select coalesce(sum(repeats), 0) from notifications) as r;
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
update contacts set first_name = 'Faye' where id = pg_temp.k('Fay');
update contacts set first_name = 'Fay' where id = pg_temp.k('Faye');
update contacts set phone = '+12125550002' where id = pg_temp.k('Ana');
select pg_temp.as_member('dddddddd-dddd-dddd-dddd-dddddddddddd');
update contacts set email = 'mo@example.test' where id = pg_temp.k('Fay');
select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
update contacts set email = 'wendy@example.test' where id = pg_temp.k('Fay');
select pg_temp.as_member('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
update contacts set email = 'eve@example.test' where id = pg_temp.k('Gil');
select pg_temp.signed_out();
update contacts set email = 'sync@example.test' where id = pg_temp.k('Fay');
select is((select (count(*) - (select n from before_quiet)) || ':' || (coalesce(sum(repeats), 0) - (select r from before_quiet)) from notifications), '0:0',
  'no alert for: a name change, an hvac client, a member with the money grant, the owner, an outside agency''s funding client, the server');
-- correctness M2: past 3 an hour, the owner's tasks fold into one and the alerts into one line to the contacts list (Fay's fourth change
-- above was the first past three alerts)
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
update contacts set phone = '+12125550201' where id = pg_temp.k('Bo');
update contacts set phone = '+12125550202' where id = pg_temp.k('Cy');
update contacts set phone = '+12125550203' where id = pg_temp.k('Di');
update contacts set phone = '+12125550204' where id = pg_temp.k('Ed');
select pg_temp.signed_out();
select is((select string_agg(coalesce(contact_id::text, '-') || ':' || title, ' | ' order by id) from tasks where client_id = pg_temp.c('F')),
  pg_temp.k('Fay') || ':Check the phone change on Fay Moss (by sam@agency.test) | ' || pg_temp.k('Bo') || ':Check the phone change on Bo One (by sam@agency.test) | '
  || pg_temp.k('Cy') || ':Check the phone change on Cy Two (by sam@agency.test) | -:Check 8 address changes by sam@agency.test',
  'three tasks an hour, then one task counting the hour''s changes (from the audit log: Fay''s four and four more)');
select is((select string_agg(n.text || ' ' || n.link || ' x' || n.repeats, ' | ' order by n.id) from notifications n where n.text like 'More %'),
  'More contacts'' email or phone changed this hour. Check the contacts and their tasks. /clients/' || pg_temp.c('F') || '/contacts x5',
  'and every alert past the third this hour is one line to the contacts list');
-- fix 1b (security F1): the count comes from the audit log, never the task's title, which a member may edit
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
update tasks set title = 'Check 3000000000 address changes by x' where engine_key like 'contact_address_fold:%';
select lives_ok($$update contacts set phone = '+12125550205' where id = pg_temp.k('Ed')$$, 'a title a member edited never makes a later change fail');
select pg_temp.signed_out();
select is((select title from tasks where engine_key like 'contact_address_fold:%'), 'Check 9 address changes by sam@agency.test', '... and the count is the audit log''s');

-- ---------------------------------------------------------------- C603: a call-back before a stored account number changes

-- security M1, correctness I1: contacts.phone_changed_at, stamped by a trigger on every write of phone, whoever writes
select is((select phone_changed_at = now() from contacts where id = pg_temp.k('Fay')), true, 'a phone written is stamped');
create function pg_temp.phone_age(p_first text, p_days int) returns void language plpgsql as $$
begin
  alter table contacts disable trigger contacts_phone_changed_at;
  update contacts set phone_changed_at = now() - make_interval(days => p_days) where id = pg_temp.k(p_first);
  alter table contacts enable trigger contacts_phone_changed_at;
end $$;
select pg_temp.phone_age('Fay', 400);
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
update contacts set phone_changed_at = now() - interval '1000 days', first_name = 'Fay' where id = pg_temp.k('Fay');
select pg_temp.signed_out();
select is((select phone_changed_at = now() - interval '400 days' from contacts where id = pg_temp.k('Fay')), true,
  'another write keeps it, and a member cannot set it');
insert into contacts (client_id, first_name, phone) select pg_temp.c('F'), v.n, v.p from (values ('Gus', '+12125550301'), ('Hal', null)) v (n, p);
select is((select string_agg(first_name || ':' || coalesce((phone_changed_at = now())::text, 'none'), ',' order by first_name) from contacts where first_name in ('Gus', 'Hal')),
  'Gus:true,Hal:none', 'a new contact''s phone is stamped too');

create function pg_temp.save(p_first text, p_kind text, p_last4 text) returns bigint language sql as $$
  select vault_value_set(pg_temp.c('F'), pg_temp.k(p_first), p_kind, p_last4, '\x0101', '\x0102', 'v1')
$$;
create function pg_temp.callback(p_first text, p_last4 text) returns jsonb language sql as $$ select vault_callback_record(pg_temp.c('F'), pg_temp.k(p_first), p_last4) $$;
create function pg_temp.saved_ago(p_first text, p_days int) returns void language sql as $$
  update public.vault_access_log l set created_at = now() - make_interval(days => p_days)
  from public.vault_values v where v.id = l.item_id and l.item_kind = 'value' and v.contact_id = pg_temp.k(p_first) and v.kind = 'account_number'
$$;
select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select lives_ok($$select pg_temp.save('Fay', 'account_number', '1234')$$, 'the first account number needs no call-back');
select throws_ok($$select pg_temp.save('Fay', 'account_number', '5678')$$, 'VT001', null, 'replacing it is refused until a call-back is recorded');
select pg_temp.signed_out();
select pg_temp.phone_age('Fay', 10);
select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select throws_ok($$select pg_temp.callback('Fay', '5678')$$, 'VT003', null, 'a number on file changed in the last 30 days is not a known number');
select pg_temp.signed_out();
-- fix 1b: once the number is 30 days old it is known, whenever the account number was saved, so the account can always be replaced
select pg_temp.saved_ago('Fay', 60);
select pg_temp.phone_age('Fay', 40);
select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select throws_ok($$select pg_temp.callback('Fay', '12')$$, '22023', null, 'the person types the confirmed account''s last four digits');
select is(pg_temp.callback('Fay', '5678') - 'called_at', jsonb_build_object('phone_last4', '9997', 'phone_changed_at', now() - interval '40 days'),
  'a call-back to a number 30 days old is recorded, though it changed after the account number was saved');
select throws_ok($$select pg_temp.save('Fay', 'account_number', '9999')$$, 'VT004', null, 'a number not ending in the confirmed four is refused');
select lives_ok($$select pg_temp.save('Fay', 'account_number', '5678')$$, 'the confirmed one is saved');
select throws_ok($$select pg_temp.save('Fay', 'account_number', '5678')$$, 'VT001', null, 'one call-back, one change');
select pg_temp.signed_out();
select is((select called_by::text || ':' || phone || ':' || account_last4 || ':' || used_by || ':' || (value_id = (select id from vault_values where kind = 'account_number' and contact_id = pg_temp.k('Fay')))
           from private.vault_callbacks),
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:+12125559997:5678:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:true', 'it keeps who called, the number, the four, who used it and the value it allowed');
select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select pg_temp.callback('Fay', '4321');
select pg_temp.signed_out();
update contacts set phone = '+12125550999' where id = pg_temp.k('Fay');
select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select throws_ok($$select pg_temp.save('Fay', 'account_number', '4321')$$, 'VT001', null, 'a call-back stops counting once the number on file changes');
select pg_temp.signed_out();
update private.vault_callbacks set called_at = now() - interval '25 hours', phone = '+12125550999' where used_at is null;
select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select throws_ok($$select pg_temp.save('Fay', 'account_number', '4321')$$, 'VT001', null, 'a call-back more than 24 hours old does not count');
select throws_ok($$select pg_temp.callback('Nora', '1234')$$, 'VT002', null, 'a contact with no number on file cannot be called back');
select lives_ok($$select pg_temp.save('Fay', 'ssn', '1111')$$, 'other numbers are as before');
select lives_ok($$select pg_temp.save('Fay', 'ssn', '2222')$$, '... replaced with the vault power alone');
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
select throws_ok($$select pg_temp.callback('Fay', '1234')$$, 'CR007', null, 'only those who may replace a stored number record its call-back');
select throws_ok($$select * from private.vault_callbacks$$, '42501', null, 'the call-backs'' table is closed to members');
select pg_temp.signed_out();
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.vault_callback_record(bigint, bigint, text)', 'execute'), ',' order by r)
           from unnest(array['anon', 'authenticated']) r),
  'anon:false,authenticated:true', 'members record a call-back; nobody signed out can');
select hasnt_function('public', 'vault_callback_record', array['bigint', 'bigint'], 'the call-back without the four digits is gone');
select is((select count(*)::int from audit_log where action = 'vault.callback' and client_id = pg_temp.c('F')), 2, 'each call-back is in the audit log');

select * from finish();
rollback;
