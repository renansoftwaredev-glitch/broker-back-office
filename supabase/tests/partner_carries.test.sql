begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(45);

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

-- Task 92-6, partner data and abuse carries (task-92-plan.md): C36 (link and form counted apart), C37 (no sensitive number in a referral's
-- names), C39 (the opt-out guard reads marketing rows only), C40 (the submitter's address in its own column), C42 (the TIN the partner gave),
-- C43 (a per-session limit on the portal's Sign and TIN posts), C45 (a TIN only while the W-9 waits to be signed), C47 (a partner's contact
-- is no lead), C48 (the vault log names the partner portal), C49 (a former person's open request is voided).
-- Fixtures (superuser; rolled back at the end), client back-dated one day:
-- M = owner of agency 1 (funding client A). A's partners: P1 Lakeshore (Dana, session s1, earns commission), P2 Meridian (Priya, session s2)
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, pack_key, created_at) select id, 'A', 'funding', now() - interval '1 day' from agencies;

create function pg_temp.h(p text) returns bytea language sql immutable as $$ select extensions.digest(p, 'sha256') $$;
grant execute on function pg_temp.h(text) to authenticated, service_role;

insert into pipelines (client_id, key, name, position) select id, 'business_funding', 'Business funding', 0 from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, 'new_application', 'New Application', 0, 'open' from pipelines p;

insert into partner_programs (client_id, name) select id, 'Trifecta Funding' from clients;
insert into partners (client_id, code, name, kind, status, earns_commission)
  select c.id, v.code, v.name, 'iso', 'active', v.earns from clients c
  join (values ('P-0001', 'Lakeshore', true), ('P-0002', 'Meridian', false)) v (code, name, earns) on true;
insert into partner_users (client_id, partner_id, name, email)
  select x.client_id, x.id, v.person, v.email from partners x
  join (values ('P-0001', 'Dana Whitfield', 'dana@example.com'), ('P-0002', 'Priya Raman', 'priya@example.com')) v (code, person, email) on v.code = x.code;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select pg_temp.h(v.s), u.client_id, u.id, now() + interval '7 days' from partner_users u
  join (values ('dana@example.com', 's1'), ('priya@example.com', 's2')) v (e, s) on v.e = u.email;

insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid()
  from clients c;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.tpl(p_client bigint, p_name text) returns bigint language sql as $$
  select public.signing_template_save(p_client, null, p_name, p_name, (select id from vault_documents where client_id = p_client),
    sha256('orig'::bytea), 1, '[{"position": 1, "role": "Partner", "signer": "contact"}]',
    30, 3, '[{"signer_position": 1, "kind": "signature", "page": 1, "x": 0.1, "y": 0.8, "w": 0.3, "h": 0.05, "required": true}]', true);
$$;
grant execute on function pg_temp.tpl(bigint, text) to authenticated;
create function pg_temp.exp() returns timestamptz language sql stable as $$ select now() + interval '30 days' $$;
grant execute on function pg_temp.exp() to authenticated;
-- r(first, last, business, email, phone): a referral's fields; k: the consent from an address
create function pg_temp.r(f text, l text, b text, e text, ph text) returns jsonb language sql immutable as $$
  select jsonb_build_object('first_name', f, 'last_name', l, 'business_name', b, 'email', e, 'phone', ph, 'purpose', 'Equipment') $$;
create function pg_temp.k(ip text) returns jsonb language sql immutable as $$
  select jsonb_build_object('version', 'v2', 'sha256', repeat('a', 64), 'ip', ip, 'user_agent', 'Test browser') $$;
grant execute on function pg_temp.r(text, text, text, text, text), pg_temp.k(text) to authenticated, service_role;

create temp table fx as
select (select id from clients) as a, (select code from partner_programs) as code,
       (select id from partners where code = 'P-0001') as p1, (select id from partners where code = 'P-0002') as p2,
       (select ref_code from partners where code = 'P-0001') as ref1, (select ref_code from partners where code = 'P-0002') as ref2,
       '11111111-1111-1111-1111-111111111111'::uuid as m;
grant select on fx to authenticated, service_role;

select pg_temp.as((select m from fx));
create temp table t as select pg_temp.tpl((select a from fx), 'Partner agreement') as agree, pg_temp.tpl((select a from fx), 'W-9') as w9;
select public.partner_documents_save((select a from fx), (select agree from t), (select w9 from t), (select agree from t));
reset role;
grant select on t to authenticated, service_role;

-- ---------------------------------------------------------------- who may call what

select is(
  (select array_agg(has_function_privilege(rl, 'public.partner_portal_try(text, bytea)', 'execute') order by rl)
   from unnest(array['anon', 'authenticated', 'service_role']) rl),
  array[false, false, true], 'the portal''s try counter is the service role''s only (C43)');
select is((select count(*) from pg_proc where proname in ('partner_referral_submit', 'referral_consent', 'partner_tin_save', 'partner_document_send',
                                                         'partner_documents_read', 'partner_portal_try', 'vault_access_page')),
  7::bigint, 'one of each (no overloads)');

-- ---------------------------------------------------------------- C47: a partner's contact is no lead

select pg_temp.as((select m from fx));
create temp table r1 as select public.partner_document_send((select a from fx), (select p1 from fx), 'agreement', pg_temp.exp()) as id;
reset role;
grant select on r1 to authenticated, service_role;
create temp table k1 as select contact_id as id from partners where id = (select p1 from fx);
grant select on k1 to authenticated, service_role;
select is((select source from contacts where id = (select id from k1)), 'Partner', 'Dana''s contact is made with source Partner');
select is((select count(*) from private.automation_events where contact_id = (select id from k1) and kind in ('contact.created', 'contact.tag_added')),
  0::bigint, 'and starts no "New contact" or "Tag added" workflow (C47)');
insert into contacts (client_id, first_name, email, source) select a, 'Lead', 'lead@example.com', 'Website' from fx;
select is((select count(*) from private.automation_events e join contacts k on k.id = e.contact_id where k.email = 'lead@example.com' and e.kind = 'contact.created'),
  1::bigint, 'a contact from any other source still does');
-- fix round 1 (I2): only partner_document_send's own insert is skipped, never a lead staff label "Partner"
insert into contacts (client_id, first_name, email, source) select a, 'Referred', 'referred@example.com', 'Partner' from fx;
select is((select count(*) from private.automation_events e join contacts k on k.id = e.contact_id where k.email = 'referred@example.com' and e.kind = 'contact.created'),
  1::bigint, 'a lead staff add with source "Partner" still starts "New contact" workflows (I2)');
select is(coalesce(current_setting('trifecta.partner_contact', true), ''), '', 'the send clears its marker after its insert');

-- ---------------------------------------------------------------- C49: the former person's open request is voided

-- Sam is already a contact of A, and the funding file holds his SSN (staff typed it; the partner never gave it)
insert into contacts (client_id, first_name, email, source) select a, 'Sam', 'sam@example.com', 'Website' from fx;
insert into vault_values (client_id, contact_id, kind, last4, received_on)
  select a, (select id from contacts where email = 'sam@example.com'), 'ssn', '1111', current_date from fx;
insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
  select client_id, id, '\x09', '\xaaaa', 'v1' from vault_values;
select pg_temp.as((select m from fx));
select public.partner_user_update((select a from fx), (select id from partner_users where email = 'dana@example.com'), 'Sam Ortiz', 'sam@example.com');
create temp table r2 as select public.partner_document_send((select a from fx), (select p1 from fx), 'agreement', pg_temp.exp()) as id;
reset role;
grant select on r2 to authenticated, service_role;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select pg_temp.h('s4'), u.client_id, u.id, now() + interval '7 days' from partner_users u where u.email = 'sam@example.com';
select is((select status from signing_requests where id = (select id from r1)), 'voided', 'Dana''s open agreement is voided when Sam''s goes (C49)');
select is((select count(*) from audit_log where action = 'signing.voided' and object_id = (select id from r1)::text), 1::bigint, 'and the void is audited');
select is((select k.email from signing_requests q join contacts k on k.id = q.contact_id where q.id = (select id from r2)), 'sam@example.com',
  'the new one goes to Sam''s own contact');
select pg_temp.as((select m from fx));
select throws_ok($$select public.partner_document_send((select a from fx), (select p1 from fx), 'agreement', pg_temp.exp())$$, 'PD004', null,
  'an open request to the same person still blocks a second one');
reset role;

-- ---------------------------------------------------------------- C45: a TIN only while the W-9 waits to be signed

select pg_temp.as((select m from fx));
create temp table w1 as select public.partner_document_send((select a from fx), (select p1 from fx), 'w9', pg_temp.exp()) as id;
select public.signing_void((select a from fx), (select id from w1), 'Wrong form');
reset role;
grant select on w1 to authenticated, service_role;
create temp table k4 as select contact_id as id from partners where id = (select p1 from fx);
grant select on k4 to authenticated, service_role;
set local role service_role;
select is(public.partner_tin_save((select code from fx), pg_temp.h('s4'), (select id from k4), 'ein', '6789', '\xc1c2', '\x03', 'v1'), 'not_ready',
  'no taxpayer ID after the W-9 was voided (C45)');
reset role;
select pg_temp.as((select m from fx));
select public.partner_document_send((select a from fx), (select p1 from fx), 'w9', pg_temp.exp());
reset role;

-- ---------------------------------------------------------------- C42: the TIN the partner gave

set local role service_role;
select is((select public.partner_documents_read((select code from fx), pg_temp.h('s4')) ->> 'tin'), null,
  'an SSN the partner never gave does not read as theirs (C42)');
select is(public.partner_tin_save((select code from fx), pg_temp.h('s4'), (select id from k4), 'ssn', '2222', '\xbbbb', '\x03', 'v1'), 'on_file',
  'the portal never replaces a number the partner did not give');
reset role;
select is((select array[v.last4, encode(s.ciphertext, 'hex')] from vault_values v join private.vault_secrets s on s.value_id = v.id
           where v.contact_id = (select id from k4) and v.kind = 'ssn'), array['1111', 'aaaa'], 'the SSN on file is as it was');
set local role service_role;
select is(public.partner_tin_save((select code from fx), pg_temp.h('s4'), (select id from k4), 'ein', '6789', '\xc1c2', '\x03', 'v1'), 'saved',
  'Sam gives an EIN, the kind he wants to be paid under');
reset role;
select is((select tin_value_id from partners where id = (select p1 from fx)),
  (select id from vault_values where contact_id = (select id from k4) and kind = 'ein'), 'the partner records the value it gave');
set local role service_role;
select is((select public.partner_documents_read((select code from fx), pg_temp.h('s4')) ->> 'tin'), 'ein', 'and the portal reads that one');
select is(public.partner_tin_save((select code from fx), pg_temp.h('s4'), (select id from k4), 'ein', '4321', '\xd1', '\x03', 'v1'), 'on_file',
  'once given, it is on file');
reset role;

-- fix round 1 (I1): the same number as the one in the file (its last 4) is linked as the partner's own, never replaced. Meridian now earns
-- commission; Priya is a contact whose funding file holds her SSN (last 4 5555).
update partners set earns_commission = true where id = (select p2 from fx);
insert into contacts (client_id, first_name, email, source) select a, 'Priya', 'priya@example.com', 'Website' from fx;
insert into vault_values (client_id, contact_id, kind, last4, received_on)
  select a, (select id from contacts where email = 'priya@example.com'), 'ssn', '5555', current_date from fx;
insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
  select client_id, id, '\x09', '\xcccc', 'v1' from vault_values where last4 = '5555';
select pg_temp.as((select m from fx));
select public.partner_document_send((select a from fx), (select p2 from fx), 'w9', pg_temp.exp());
reset role;
create temp table k2 as select id from contacts where email = 'priya@example.com';
grant select on k2 to authenticated, service_role;
-- Task 92-7: the payout gate counts the taxpayer ID the partner gave, not any number in the contact's file
select is((select tin from private.partner_on_file((select a from fx), (select p2 from fx))), false,
  'a number the partner never gave does not count for a payout (92-7)');
set local role service_role;
select is(public.partner_tin_save((select code from fx), pg_temp.h('s2'), (select id from k2), 'ssn', '4444', '\xdddd', '\x03', 'v1'), 'on_file',
  'another SSN than the one in her file is not saved (I1)');
select is(public.partner_tin_save((select code from fx), pg_temp.h('s2'), (select id from k2), 'ssn', '5555', '\xdddd', '\x03', 'v1'), 'saved',
  'the same SSN is linked as hers');
select is((select public.partner_documents_read((select code from fx), pg_temp.h('s2')) ->> 'tin'), 'ssn', 'so the portal reads it and the W-9 can be signed');
reset role;
select is((select array[v.last4, encode(s.ciphertext, 'hex'), (select count(*) from vault_values where contact_id = (select id from k2))::text]
           from vault_values v join private.vault_secrets s on s.value_id = v.id where v.contact_id = (select id from k2)),
  array['5555', 'cccc', '1'], 'the stored number is unchanged and nothing else is stored');
select is((select tin_value_id from partners where id = (select p2 from fx)), (select id from vault_values where contact_id = (select id from k2)),
  'Meridian records that value as the one it gave');
select is((select after from audit_log where action = 'partner.tin_saved' and object_id = (select p2 from fx)::text), '{"kind": "ssn", "matched": true}'::jsonb,
  'the audit says it was matched, never a digit');
select is((select array_agg(l.action || ' ' || coalesce(l.source, 'none')) from vault_access_log l
           join vault_values v on v.id = l.item_id and l.item_kind = 'value' where v.contact_id = (select id from k2)),
  array['confirm partner_portal'], 'and the vault log says the partner portal confirmed it');
select is((select tin from private.partner_on_file((select a from fx), (select p2 from fx))), true, 'once it is theirs, it counts (92-7)');

-- ---------------------------------------------------------------- C48: the vault log names the partner portal

select is((select array_agg(l.action || ' ' || coalesce(l.source, 'none')) from vault_access_log l
           join vault_values v on v.id = l.item_id and l.item_kind = 'value' where v.contact_id = (select id from k4) and v.kind = 'ein'),
  array['upload partner_portal'], 'the save is logged as the partner portal''s (C48)');
select pg_temp.as((select m from fx));
select is((select array_agg(p.source) from public.vault_access_page((select a from fx), 0, 50) p where p.item_class = 'ein'), array['partner_portal'],
  'and the owners'' log page reads it');
reset role;

-- ---------------------------------------------------------------- C43: the portal's posts per session

set local role service_role;
select is((select array_agg(public.partner_portal_try((select code from fx), pg_temp.h('s2'))) from generate_series(1, 11)),
  array_fill(true, array[10]) || false, '10 Sign or TIN posts per session in 15 minutes, then no more (C43)');
select is(public.partner_portal_try((select code from fx), pg_temp.h('s4')), true, 'another session has its own count');
select is(public.partner_portal_try((select code from fx), pg_temp.h('nope')), null, 'an unknown session counts nothing');
select is(public.partner_portal_try('ZZZZZZZZ', pg_temp.h('s4')), null, 'nor another program''s address');
reset role;
update partner_sessions set tries_from = now() - interval '16 minutes' where id_hash = pg_temp.h('s2');
set local role service_role;
select is(public.partner_portal_try((select code from fx), pg_temp.h('s2')), true, 'after 15 minutes the count starts again');
reset role;

-- ---------------------------------------------------------------- C40: the submitter's address stays the submitter's

set local role service_role;
create temp table l1 as select public.partner_referral_submit((select code from fx), null, (select ref1 from fx),
  pg_temp.r('Tom', 'Diaz', 'Diaz Auto', 'tom@example.com', '+13125550301'), pg_temp.k('198.51.100.1'), pg_temp.h('cx')) as r;
select ok(public.partner_referral_owner_confirm((select code from fx), pg_temp.h('cx'), pg_temp.k('198.51.100.2')), 'the owner confirms from another address');
reset role;
grant select on l1 to service_role;
select is((select array[submit_ip, owner_ip] from referrals where id = (select (r ->> 'referral_id')::bigint from l1)), array['198.51.100.1', '198.51.100.2'],
  'the referral keeps the submitter''s address apart from the owner''s (C40)');
set local role service_role;
select is((select array_agg(public.partner_referral_submit((select code from fx), null, (select ref1 from fx),
             pg_temp.r('Own', 'N' || i, 'Biz ' || i, 'own' || i || '@example.com', '+1312555' || lpad((400 + i)::text, 4, '0')), pg_temp.k('198.51.100.1'), null) ->> 'result')
           from generate_series(1, 5) i), array['ok', 'ok', 'ok', 'ok', 'limited'], 'so the confirmation does not free the submitter''s 5 an hour');
reset role;

-- ---------------------------------------------------------------- C36: link posts do not use up the partner's own form

set local role service_role;
select is((select array_agg(public.partner_referral_submit((select code from fx), null, (select ref2 from fx),
             pg_temp.r('Link', 'N' || i, 'Link Biz ' || i, 'link' || i || '@example.com', '+1312556' || lpad(i::text, 4, '0')),
             pg_temp.k('192.0.2.' || (i / 5 + 1)), null) ->> 'result' order by i)
           from generate_series(0, 20) i), array_fill('ok'::text, array[20]) || 'limited'::text, 'a partner''s link takes 20 an hour');
select is(public.partner_referral_submit((select code from fx), pg_temp.h('s2'), null,
            pg_temp.r('Form', 'Owner', 'Form Biz', 'form@example.com', '+13125557001'), pg_temp.k('203.0.113.9'), null) ->> 'result', 'ok',
  'and the partner''s own form still works (C36)');
reset role;

-- ---------------------------------------------------------------- C37: no sensitive number in a referral's names

set local role service_role;
select throws_ok($$select public.partner_referral_submit((select code from fx), pg_temp.h('s2'), null,
  pg_temp.r('Ann', 'Lee', 'Lee Co 123-45-6789', 'ann@example.com', '+13125557002'), pg_temp.k('203.0.113.9'), null)$$, 'CR020', null,
  'a business name with an SSN is refused (C37)');
select throws_ok($$select public.partner_referral_submit((select code from fx), pg_temp.h('s2'), null,
  pg_temp.r('4111 1111 1111 1111', 'Lee', 'Lee Co', 'ann@example.com', '+13125557002'), pg_temp.k('203.0.113.9'), null)$$, 'CR020', null,
  'so is a first name with a card number');
select throws_ok($$select public.partner_referral_submit((select code from fx), pg_temp.h('s2'), null,
  pg_temp.r('Ann', '123 45 6789', 'Lee Co', 'lead@example.com', '+13125557002'), pg_temp.k('203.0.113.9'), null)$$, 'CR020', null,
  'and a last name with an SSN, for a known contact too');
reset role;
select is((select count(*) from companies where name like 'Lee Co%'), 0::bigint, 'nothing is stored');

-- ---------------------------------------------------------------- C39: the opt-out guard reads marketing rows only

insert into contacts (client_id, first_name, email) select a, 'Ruth', 'ruth@example.com' from fx;
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select k.client_id, k.id, 'email', v.purpose, v.status, v.source, now() - v.age from contacts k
  join (values ('marketing', 'revoked', 'unsubscribe', interval '1 day'), ('transactional', 'granted', 'staff', interval '1 hour')) v (purpose, status, source, age) on true
  where k.email = 'ruth@example.com';
select private.referral_consent((select a from fx), (select id from contacts where email = 'ruth@example.com'), 0, '{}');
select is((select array_agg(channel || ' ' || purpose || ' ' || status order by id) from consents where contact_id = (select id from contacts where email = 'ruth@example.com')),
  array['email marketing revoked', 'email transactional granted', 'voice marketing granted'],
  'a newer transactional email row does not hide the marketing opt-out (C39)');

select * from finish();
rollback;
