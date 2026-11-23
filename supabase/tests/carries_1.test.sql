begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(38);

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
-- Fixtures (superuser; rolled back): agency O (ours: owner W, staff S without the money grant, staff M with it), F funding and A hvac;
-- agency X (outside: staff E) with G funding. Fay and Nora (no phone) on F, Ana on A, Gil on G.
insert into auth.users (id, raw_user_meta_data) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"full_name": "Wendy Owner"}'), ('cccccccc-cccc-cccc-cccc-cccccccccccc', '{"full_name": "Sam Staff"}'),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', '{"full_name": "Mo Money"}'), ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '{"full_name": "Eve Outside"}');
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
                                                                                       ('A', 'Ana', 'Ruiz', '+12125550102'), ('G', 'Gil', 'Park', '+12125550103')) v (c, f, l, p) on v.c = c.name;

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
-- 10.13's public booking page gave a paid booking its pay link before any change link: made after the migration, before the new code's
-- first key, it has neither a key nor a change link
create temp table ap as
select pg_temp.appt('A', (select s.since + interval '1 second' from private.link_keys_since s)) as win,
       pg_temp.appt('A', now()) as later, pg_temp.appt('A', now()) as keyed;
select link_key(pg_temp.c('A'), 'appointment', (select keyed from ap)); -- the new code's first key, made now
select is(booking_pay_legacy(pg_temp.c('A'), (select win from ap)), true, 'a paid booking made between the push and the deploy keeps its old-style pay link');
select is(booking_pay_legacy(pg_temp.c('F'), (select win from ap)), false, '... never for another client''s');
select is(booking_pay_legacy(pg_temp.c('A'), (select later from ap)), false, 'one made once the new code made keys is refused');
select is(booking_pay_legacy(pg_temp.c('A'), (select keyed from ap)), false, 'and so is one with a key');
delete from private.appointment_link_keys;
select is(booking_pay_legacy(pg_temp.c('A'), (select win from ap)), false, 'with no key made yet, the window has no end and nothing opens');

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
select is(pg_temp.alerts(), 'Sam Staff changed the email of Fay Moss', 'the owner is alerted, naming who changed what');
select is((select link from notifications where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), '/clients/' || pg_temp.c('F') || '/contacts/' || pg_temp.k('Fay'), '... with a link to the contact');
select is((select assignee_user_id::text || ':' || contact_id || ':' || title || ':' || (done_at is null) from tasks where client_id = pg_temp.c('F')),
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:' || pg_temp.k('Fay') || ':Check the email change on Fay Moss (by Sam Staff):true', '... and gets a task on the contact');
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
update contacts set phone = '+12125559999' where id = pg_temp.k('Fay');
update contacts set email = 'sam-2@example.test', phone = '+12125559998' where id = pg_temp.k('Fay');
select pg_temp.signed_out();
select is(pg_temp.alerts(), 'Sam Staff changed the email of Fay Moss | Sam Staff changed the phone of Fay Moss | Sam Staff changed the email and phone of Fay Moss',
  'each change is its own alert: the phone, then both');
select is((select string_agg(text || coalesce(link, ''), '') ~ '@|[0-9]{7}|555' from notifications), false, 'no alert names the old or the new address or number');
select is((select count(*)::int || ':' || min(title) || ':' || bool_and(done_at is null) from tasks where client_id = pg_temp.c('F')),
  '1:Check the email and phone change on Fay Moss (by Sam Staff):true', 'one task per owner and contact, naming the newest change');
update tasks set done_at = now() where client_id = pg_temp.c('F');
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
update contacts set phone = '+12125559997' where id = pg_temp.k('Fay');
select pg_temp.signed_out();
select is((select (done_at is null)::text from tasks where client_id = pg_temp.c('F')), 'true', 'a finished task opens again on the next change');
create temp table before_quiet as select (select count(*) from notifications) as n;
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
select is((select count(*) from notifications) - (select n from before_quiet), 0::bigint,
  'no alert for: a name change, an hvac client, a member with the money grant, the owner, an outside agency''s funding client, the server');

-- ---------------------------------------------------------------- C603: a call-back before a stored account number changes

create function pg_temp.save(p_first text, p_kind text, p_last4 text) returns bigint language sql as $$
  select vault_value_set(pg_temp.c('F'), pg_temp.k(p_first), p_kind, p_last4, '\x0101', '\x0102', 'v1')
$$;
create function pg_temp.callback(p_first text) returns jsonb language sql as $$ select vault_callback_record(pg_temp.c('F'), pg_temp.k(p_first)) $$;
select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select lives_ok($$select pg_temp.save('Fay', 'account_number', '1234')$$, 'the first account number needs no call-back');
select throws_ok($$select pg_temp.save('Fay', 'account_number', '5678')$$, 'VT001', null, 'replacing it is refused until a call-back is recorded');
select is(pg_temp.callback('Fay') - 'called_at', '{"phone_last4": "9997"}'::jsonb, 'the call-back to the number on file is recorded');
select lives_ok($$select pg_temp.save('Fay', 'account_number', '5678')$$, 'then the number changes');
select throws_ok($$select pg_temp.save('Fay', 'account_number', '9012')$$, 'VT001', null, 'one call-back, one change');
select pg_temp.signed_out();
select is((select called_by::text || ':' || phone || ':' || (used_at is not null) from private.vault_callbacks),
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:+12125559997:true', 'it keeps who called, the number on file, and that it was used');
update private.vault_callbacks set called_at = now() - interval '25 hours', used_at = null;
select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select throws_ok($$select pg_temp.save('Fay', 'account_number', '9012')$$, 'VT001', null, 'a call-back more than 24 hours old does not count');
select throws_ok($$select pg_temp.callback('Nora')$$, 'VT002', null, 'a contact with no number on file cannot be called back');
select lives_ok($$select pg_temp.save('Fay', 'ssn', '1111')$$, 'other numbers are as before');
select lives_ok($$select pg_temp.save('Fay', 'ssn', '2222')$$, '... replaced with the vault power alone');
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
select throws_ok($$select pg_temp.callback('Fay')$$, 'CR007', null, 'only those who may replace a stored number record its call-back');
select throws_ok($$select * from private.vault_callbacks$$, '42501', null, 'the call-backs'' table is closed to members');
select pg_temp.signed_out();
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.vault_callback_record(bigint, bigint)', 'execute'), ',' order by r)
           from unnest(array['anon', 'authenticated']) r),
  'anon:false,authenticated:true', 'members record a call-back; nobody signed out can');
select is((select count(*)::int from audit_log where action = 'vault.callback' and client_id = pg_temp.c('F')), 1, 'each call-back is in the audit log');

select * from finish();
rollback;
