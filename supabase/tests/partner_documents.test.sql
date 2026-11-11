begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(69);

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

-- Partner agreement and W-9 (Task 94c; EN181; spec §10): the program's two templates, sending them through the e-sign to the partner's
-- contact, the partner's view of their documents, and the taxpayer ID in the vault (never anywhere else).
-- Fixtures (superuser; rolled back at the end), clients back-dated one day:
-- M = owner of agency 1 (funding client A)   S = staff of agency 1, assigned to A, no vault grant   M2 = owner of agency 2 (client C)
-- A's partners: P1 Lakeshore (Dana, session s1), P2 Meridian (Priya, session s2; already a contact), P3 Paused Co (paused, session s3)
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.c, 'funding', now() - interval '1 day' from agencies a
  join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';

create function pg_temp.h(p text) returns bytea language sql immutable as $$ select extensions.digest(p, 'sha256') $$;
grant execute on function pg_temp.h(text) to authenticated, service_role;

insert into partner_programs (client_id, name) select id, 'Trifecta Funding' from clients where name = 'A';
insert into partner_programs (client_id, name) select id, 'Other program' from clients where name = 'C';
insert into partners (client_id, code, name, kind, status)
  select c.id, v.code, v.name, 'iso', v.st from clients c
  join (values ('P-0001', 'Lakeshore', 'active'), ('P-0002', 'Meridian', 'active'), ('P-0003', 'Paused Co', 'paused')) v (code, name, st) on true
  where c.name = 'A';
insert into partner_users (client_id, partner_id, name, email)
  select x.client_id, x.id, v.person, v.email from partners x
  join (values ('P-0001', 'Dana Whitfield', 'dana@example.com'), ('P-0002', 'Priya Raman', 'priya@example.com'), ('P-0003', 'Pat Paused', 'pat@example.com')) v (code, person, email)
    on v.code = x.code;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select pg_temp.h(v.s), u.client_id, u.id, now() + interval '7 days' from partner_users u
  join (values ('dana@example.com', 's1'), ('priya@example.com', 's2'), ('pat@example.com', 's3')) v (e, s) on v.e = u.email;
-- Priya is already a contact of A, under another spelling of her name
insert into contacts (client_id, first_name, last_name, email) select id, 'Priya R', null, 'Priya@Example.com' from clients where name = 'A';

-- a stored contract PDF per client for each template, and one more for A
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', v.f, 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid()
  from clients c cross join (values ('contract-1.pdf'), ('contract-2.pdf')) v (f);
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create function pg_temp.as(p_user uuid, p_aal text default 'aal2', p_mfa_age int default null) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal, 'amr', case when p_mfa_age is not null then
    json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::int - p_mfa_age)) end)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- a template of one signer (the contact) with one signature field, saved by the caller
create function pg_temp.tpl(p_client bigint, p_name text, p_file text) returns bigint language sql as $$
  select public.signing_template_save(p_client, null, p_name, p_name, (select id from vault_documents where client_id = p_client and file_name = p_file),
    sha256('orig'::bytea), 1, '[{"position": 1, "role": "Partner", "signer": "contact"}]',
    30, 3, '[{"signer_position": 1, "kind": "signature", "page": 1, "x": 0.1, "y": 0.8, "w": 0.3, "h": 0.05, "required": true}]', true);
$$;
grant execute on function pg_temp.tpl(bigint, text, text) to authenticated;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select code from partner_programs p join clients c on c.id = p.client_id where c.name = 'A') as code,
       (select code from partner_programs p join clients c on c.id = p.client_id where c.name = 'C') as code2,
       (select id from partners where code = 'P-0001') as p1, (select id from partners where code = 'P-0002') as p2,
       (select id from partners where code = 'P-0003') as p3,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2,
       '44444444-4444-4444-4444-444444444444'::uuid as s;
grant select on fx to authenticated, service_role;

select pg_temp.as((select m from fx));
create temp table t as select pg_temp.tpl((select a from fx), 'Partner agreement', 'contract-1.pdf') as agree,
                              pg_temp.tpl((select a from fx), 'W-9', 'contract-2.pdf') as w9,
                              pg_temp.tpl((select a from fx), 'Partner agreement, no commission', 'contract-1.pdf') as unpaid;
reset role;
select pg_temp.as((select m2 from fx));
create temp table tc as select pg_temp.tpl((select c from fx), 'Their agreement', 'contract-1.pdf') as id;
reset role;
grant select on t, tc to authenticated, service_role;
create function pg_temp.exp() returns timestamptz language sql stable as $$ select now() + interval '30 days' $$;
grant execute on function pg_temp.exp() to authenticated;

-- ---------------------------------------------------------------- who may call what

select is(
  (select array_agg(has_function_privilege(rl, f, 'execute') order by f, rl)
   from unnest(array['public.partner_documents_save(bigint, bigint, bigint, bigint)',
                     'public.partner_document_send(bigint, bigint, text, timestamp with time zone)',
                     'public.partner_set_commission(bigint, bigint, boolean)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) rl),
  array[false, true, false, false, true, false, false, true, false], 'members choose the templates, send and set commission; anon and the service role cannot');
select is(
  (select array_agg(has_function_privilege(rl, f, 'execute') order by f, rl)
   from unnest(array['public.partner_documents_read(text, bytea)',
                     'public.partner_tin_save(text, bytea, bigint, text, text, bytea, bytea, text)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) rl),
  array[false, false, true, false, false, true], 'the partner side''s functions are the service role''s only');
select is((select count(*) from pg_proc where proname in ('partner_documents_save', 'partner_document_send', 'partner_documents_read', 'partner_tin_save',
                                                         'partner_set_commission', 'partner_add', 'partner_document_state')),
  7::bigint, 'one of each (no overloads)');
-- EN211: PostgREST answers a SQLSTATE of PT and three digits with that number as the HTTP status (PT004: status 4, which no client accepts),
-- so no function in the database raises one
select is((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p
           where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosrc ~ 'errcode = ''PT[0-9]{3}'''), null,
  'no function raises a PT code');
-- EN212b: a partner earns no commission until an owner or admin says so
select is((select array_agg(earns_commission order by code) from partners), array[false, false, false], 'every partner starts on no commission');

-- ---------------------------------------------------------------- the program's templates

select pg_temp.as((select s from fx));
select throws_ok($$select public.partner_documents_save((select a from fx), (select agree from t), (select w9 from t))$$, 'CR007', null,
  'staff cannot choose the templates');
select pg_temp.as((select m2 from fx));
select throws_ok($$select public.partner_documents_save((select a from fx), (select agree from t), (select w9 from t))$$, '42501', null,
  'another agency''s owner cannot either');
select pg_temp.as((select m from fx));
select throws_ok($$select public.partner_documents_save((select a from fx), (select id from tc), null)$$, '22023', null,
  'another client''s template is refused');
select throws_ok($$select public.partner_document_send((select a from fx), (select p1 from fx), 'agreement', pg_temp.exp())$$, 'PD003', null,
  'nothing is sent before the templates are chosen');
select lives_ok($$select public.partner_documents_save((select a from fx), (select agree from t), (select w9 from t), (select unpaid from t))$$,
  'an owner chooses all three');
reset role;
select is((select array[agreement_template_id, w9_template_id, unpaid_agreement_template_id] from partner_programs where client_id = (select a from fx)),
  (select array[agree, w9, unpaid] from t), 'the program keeps them');
select is((select array[action, after ->> 'agreement_template_id'] from audit_log where action = 'partner.documents_set'),
  array['partner.documents_set', (select agree from t)::text], 'and the choice is audited');
update signing_templates set archived_at = now() where id = (select id from tc);
select pg_temp.as((select m from fx));
update signing_templates set archived_at = now() where id = (select w9 from t);
select throws_ok($$select public.partner_documents_save((select a from fx), (select agree from t), (select w9 from t))$$, '22023', null,
  'an archived template is refused');
update signing_templates set archived_at = null where id = (select w9 from t);
-- Earns commission (EN212, EN212b): owners and admins only, audited
select pg_temp.as((select s from fx));
select throws_ok($$select public.partner_set_commission((select a from fx), (select p1 from fx), true)$$, 'CR007', null, 'staff cannot change who earns commission');
select pg_temp.as((select m from fx));
select lives_ok($$select public.partner_set_commission((select a from fx), (select p1 from fx), true)$$, 'an owner says Lakeshore earns commission');
reset role;
select is((select array[action, before ->> 'earns_commission', after ->> 'earns_commission'] from audit_log where action = 'partner.commission_set'),
  array['partner.commission_set', 'false', 'true'], 'the change is audited');

-- ---------------------------------------------------------------- sending

select pg_temp.as((select s from fx));
select throws_ok($$select public.partner_document_send((select a from fx), (select p1 from fx), 'agreement', pg_temp.exp())$$, 'CR007', null,
  'staff cannot send them');
select pg_temp.as((select m from fx), 'aal1');
select throws_ok($$select public.partner_document_send((select a from fx), (select p1 from fx), 'agreement', pg_temp.exp())$$, '42501', null,
  'not without MFA');
select pg_temp.as((select m from fx));
select throws_ok($$select public.partner_document_send((select a from fx), (select p3 from fx), 'agreement', pg_temp.exp())$$, 'PD002', null,
  'a paused partner gets nothing');
select throws_ok($$select public.partner_document_send((select a from fx), (select p1 from fx), 'contract', pg_temp.exp())$$, '22023', null,
  'only the agreement or the W-9');
create temp table r1 as select public.partner_document_send((select a from fx), (select p1 from fx), 'agreement', pg_temp.exp()) as id;
reset role;
grant select on r1 to authenticated, service_role;
create temp table k1 as select contact_id as id from partners where id = (select p1 from fx);
grant select on k1 to authenticated, service_role;
select is((select array[first_name, last_name, email, source, array_to_string(tags, ',')] from contacts where id = (select id from k1)),
  array['Dana', 'Whitfield', 'dana@example.com', 'Partner', 'partner'], 'the partner''s person becomes a contact of the client');
select is((select array[q.template_id, q.contact_id, x.contact_id] from signing_requests q join signing_signers x on x.request_id = q.id and x.position = 1
           where q.id = (select id from r1)),
  array[(select agree from t), (select id from k1), (select id from k1)], 'the agreement goes from its template, to that contact, through the e-sign');
select is((select agreement_request_id from partners where id = (select p1 from fx)), (select id from r1), 'the partner keeps the request');
select is((select array[action, after ->> 'kind', after ->> 'request_id'] from audit_log where action = 'partner.document_sent'),
  array['partner.document_sent', 'agreement', (select id from r1)::text], 'the send is audited');
select pg_temp.as((select m from fx));
select throws_ok($$select public.partner_document_send((select a from fx), (select p1 from fx), 'agreement', pg_temp.exp())$$, 'PD004', null,
  'a second one waits until the first is signed or closed');
select lives_ok($$select public.partner_document_send((select a from fx), (select p2 from fx), 'agreement', pg_temp.exp())$$, 'Meridian''s too');
select throws_ok($$select public.partner_document_send((select a from fx), (select p2 from fx), 'w9', pg_temp.exp())$$, 'PD009', null,
  'no W-9 goes to a partner who earns no commission');
reset role;
select is((select q.template_id from partners x join signing_requests q on q.id = x.agreement_request_id where x.id = (select p2 from fx)),
  (select unpaid from t), 'a partner who earns no commission gets the agreement without the pay clause');
select is((select array[k.first_name, k.email, (select count(*) from contacts where email_key = 'priya@example.com')::text] from partners x
           join contacts k on k.id = x.contact_id where x.id = (select p2 from fx)),
  array['Priya R', 'Priya@Example.com', '1'], 'an existing contact is used as it is, never changed or doubled');

-- ---------------------------------------------------------------- the partner's view

set local role service_role;
create temp table d1 as select public.partner_documents_read((select code from fx), pg_temp.h('s1')) as d;
reset role;
select is((select array[d -> 'agreement' ->> 'state', d -> 'w9' ->> 'state', coalesce(d ->> 'tin', 'none'), d ->> 'contact_id'] from d1),
  array['to_sign', 'not_sent', 'none', (select id from k1)::text], 'Dana sees her agreement to sign, no W-9 yet and no taxpayer ID');
select is((select (d -> 'agreement' ->> 'signer_id')::bigint from d1), (select id from signing_signers where request_id = (select id from r1) and position = 1),
  'with the signer the server issues her link for');
set local role service_role;
select is((select public.partner_documents_read((select code from fx), pg_temp.h('s2')) ->> 'contact_id'),
  (select contact_id::text from partners where id = (select p2 from fx)), 'Priya reads only her own partner''s documents');
select is((select array[d ->> 'earns_commission', coalesce(d -> 'w9' ->> 'state', 'no W-9'), d -> 'agreement' ->> 'state']
           from (select public.partner_documents_read((select code from fx), pg_temp.h('s2')) as d) z),
  array['false', 'no W-9', 'to_sign'], 'and, earning no commission, sees the agreement only');
select is(public.partner_documents_read((select code2 from fx), pg_temp.h('s1')), null, 'another program''s address reads nothing');
select is(public.partner_documents_read((select code from fx), pg_temp.h('s3')), null, 'nor does a paused partner''s session');
select is(public.partner_documents_read((select code from fx), pg_temp.h('nope')), null, 'nor an unknown one');

-- ---------------------------------------------------------------- the taxpayer ID

select is(public.partner_tin_save((select code from fx), pg_temp.h('s1'), (select id from k1), 'ein', '6789', '\x0102', '\x03', 'v1'), 'not_ready',
  'no taxpayer ID before the W-9 is sent');
reset role;
select pg_temp.as((select m from fx));
create temp table r2 as select public.partner_document_send((select a from fx), (select p1 from fx), 'w9', pg_temp.exp()) as id;
reset role;
grant select on r2 to authenticated, service_role;
set local role service_role;
select is(public.partner_tin_save((select code from fx), pg_temp.h('s1'), (select contact_id from partners where id = (select p2 from fx)), 'ein', '6789', '\x0102', '\x03', 'v1'),
  'none', 'never onto another partner''s contact');
select is(public.partner_tin_save((select code from fx), pg_temp.h('s2'), (select id from k1), 'ein', '6789', '\x0102', '\x03', 'v1'),
  'none', 'nor from another partner''s session');
select throws_ok($$select public.partner_tin_save((select code from fx), pg_temp.h('s1'), (select id from k1), 'dob', '1980', '\x0102', '\x03', 'v1')$$,
  '22023', null, 'an SSN or an EIN only');
select throws_ok($$select public.partner_tin_save((select code from fx), pg_temp.h('s1'), (select id from k1), 'ein', '67a9', '\x0102', '\x03', 'v1')$$,
  '22023', null, 'with four digits to show');
select is(public.partner_tin_save((select code from fx), pg_temp.h('s1'), (select id from k1), 'ein', '6789', '\xc1c2c3', '\x03', 'v1'), 'saved',
  'Dana saves her EIN');
reset role;
select is((select array[v.kind, v.last4, coalesce(v.updated_by::text, 'portal'), (v.received_on = current_date)::text] from vault_values v
           where v.contact_id = (select id from k1)),
  array['ein', '6789', 'portal', 'true'], 'it is a vault value on her contact: the last 4 to show, no team member as its author');
select is((select array[encode(s.ciphertext, 'hex'), encode(s.wrapped_key, 'hex'), s.kek_version] from private.vault_secrets s
           join vault_values v on v.id = s.value_id where v.contact_id = (select id from k1)),
  array['c1c2c3', '03', 'v1'], 'the sealed number and its wrapped key go into the vault''s secrets');
select is((select array[l.action, l.item_kind, coalesce(l.user_id::text, 'portal')] from vault_access_log l
           join vault_values v on v.id = l.item_id and l.item_kind = 'value' where v.contact_id = (select id from k1)),
  array['upload', 'value', 'portal'], 'the save is in the vault''s access log');
select is((select array[action, after::text] from audit_log where action = 'partner.tin_saved'), array['partner.tin_saved', '{"kind": "ein"}'],
  'the audit says which kind was saved, never a digit of it');
set local role service_role;
select is(public.partner_tin_save((select code from fx), pg_temp.h('s1'), (select id from k1), 'ssn', '1234', '\x0102', '\x03', 'v1'), 'on_file',
  'a partner cannot replace a taxpayer ID on file');
select is((select public.partner_documents_read((select code from fx), pg_temp.h('s1')) ->> 'tin'), 'ein', 'the partner sees only that an EIN is on file');
reset role;
select is((select count(*) from vault_values where contact_id = (select id from k1)), 1::bigint, '... and nothing else was stored');
-- acceptance 3: the number is in the vault only
select is((select count(*) from (
  select coalesce(a.before::text, '') || coalesce(a.after::text, '') as t from audit_log a
  union all select e.payload::text from private.automation_events e
  union all select x.body::text from activities x
  union all select n.text from notifications n
  union all select g.body from messages g) z where z.t like '%6789%' or z.t like '%c1c2c3%'), 0::bigint,
  'no audit row, engine event, timeline entry, alert or message holds its digits or its sealed bytes');

-- acceptance 2: staff see the last 4; opening it needs the vault power, a reason and a fresh code, and is logged
select pg_temp.as((select s from fx));
select is((select last4 from vault_values where contact_id = (select id from k1)), '6789', 'assigned staff see the last 4');
select throws_ok($$select count(*) from private.vault_secrets$$, '42501', null, 'and never the sealed number');
select is(public.vault_open('value', (select id from vault_values where contact_id = (select id from k1)), 'review', null) ->> 'code', 'NO_ACCESS',
  'staff without the vault grant cannot open it');
select pg_temp.as((select m from fx), 'aal2', null);
select is(public.vault_open('value', (select id from vault_values where contact_id = (select id from k1)), 'review', null) ->> 'code', 'STEP_UP',
  'an owner needs the authenticator code in this sign-in (C490: once per sign-in, no 5-minute window)');
select pg_temp.as((select m from fx), 'aal2', 30);
select is(public.vault_open('value', (select id from vault_values where contact_id = (select id from k1)), null, null) ->> 'code', 'REASON',
  'and a reason');
select is(public.vault_open('value', (select id from vault_values where contact_id = (select id from k1)), 'review', null) ->> 'ok', 'true',
  'with both, it opens');
reset role;
select is((select string_agg(coalesce(l.refusal, l.action), ',' order by l.id) from vault_access_log l
           join vault_values v on v.id = l.item_id and l.item_kind = 'value' where v.contact_id = (select id from k1)),
  'upload,NO_ACCESS,STEP_UP,REASON,reveal', 'every try is logged');

-- ---------------------------------------------------------------- signed, closed, sent again

set local role service_role;
select public.signing_consent((select a from fx), (select id from signing_signers where request_id = (select id from r1)), (select x.token_hash from public.signing_signers x where x.id = ((select id from signing_signers where request_id = (select id from r1)))), 2, sha256('d'::bytea), '203.0.113.9', 'Browser');
create temp table cp as select id from public.signing_document_begin((select a from fx), (select id from signing_signers where request_id = (select id from r1)), (select x.token_hash from public.signing_signers x where x.id = ((select id from signing_signers where request_id = (select id from r1)))), 1000, '\x01', 'v1', 'application/pdf');
select public.signing_complete((select a from fx), (select id from signing_signers where request_id = (select id from r1)), (select x.token_hash from public.signing_signers x where x.id = ((select id from signing_signers where request_id = (select id from r1)))), 'typed', 'Dana Whitfield',
  (select id from cp), sha256('signed'::bytea), '203.0.113.9', 'Browser', date_trunc('second', now()), null, null);
create temp table d2 as select public.partner_documents_read((select code from fx), pg_temp.h('s1')) as d;
reset role;
select is((select array[d -> 'agreement' ->> 'state', ((d -> 'agreement' ->> 'signed_at')::timestamptz is not null)::text, d -> 'w9' ->> 'state'] from d2),
  array['signed', 'true', 'to_sign'], 'once she signs, the agreement reads signed with its date; the W-9 is still to sign');
select is((select d.class from signing_requests q join vault_documents d on d.id = q.signed_document_id where q.id = (select id from r1)), 'contract',
  'the signed copy is a vault contract');
select pg_temp.as((select m from fx));
select public.signing_void((select a from fx), (select id from r2), 'Wrong form');
reset role;
set local role service_role;
select is((select public.partner_documents_read((select code from fx), pg_temp.h('s1')) -> 'w9' ->> 'state'), 'closed', 'a voided W-9 reads closed');
reset role;
select pg_temp.as((select m from fx));
select isnt(public.partner_document_send((select a from fx), (select p1 from fx), 'w9', pg_temp.exp()), (select id from r2), 'and a new one can be sent');
reset role;

-- ---------------------------------------------------------------- the sign-in email changes (review I2)

-- Dana's W-9 waits for her; then staff make Sam the person who signs in for Lakeshore
reset role;
create temp table w as select w9_request_id as id from partners where id = (select p1 from fx);
grant select on w to authenticated, service_role;
select pg_temp.as((select m from fx));
select public.partner_user_update((select a from fx), (select id from partner_users where email = 'dana@example.com'), 'Sam Ortiz', 'sam@example.com');
reset role;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select pg_temp.h('s4'), u.client_id, u.id, now() + interval '7 days' from partner_users u where u.email = 'sam@example.com';
set local role service_role;
create temp table d4 as select public.partner_documents_read((select code from fx), pg_temp.h('s4')) as d;
select is((select array[d -> 'agreement' ->> 'state', d -> 'w9' ->> 'state', coalesce(d ->> 'tin', 'none')] from d4),
  array['closed', 'closed', 'none'], 'Sam sees nothing of Dana''s to sign, and not her taxpayer ID');
select is((select d -> 'w9' ->> 'signer_id' from d4), null, 'and gets no signer to open a link for');
select is(public.partner_tin_save((select code from fx), pg_temp.h('s4'), (select id from k1), 'ssn', '4321', '\x0102', '\x03', 'v1'), 'none',
  'nor can he save a taxpayer ID onto Dana''s contact');
reset role;
select pg_temp.as((select m from fx));
create temp table r5 as select public.partner_document_send((select a from fx), (select p1 from fx), 'w9', pg_temp.exp()) as id;
reset role;
grant select on r5 to authenticated, service_role;
select is((select array[k.email, x.email, k.source] from signing_signers x join contacts k on k.id = x.contact_id where x.request_id = (select id from r5)),
  array['sam@example.com', 'sam@example.com', 'Partner'], 'a new W-9 goes to Sam''s own new contact; Dana''s open one is voided (Task 92 C49)');
select is((select array[(contact_id <> (select id from k1))::text, (w9_request_id = (select id from r5))::text] from partners where id = (select p1 from fx)),
  array['true', 'true'], 'the partner now points at Sam''s contact and his W-9');
select is((select array[email, first_name] from contacts where id = (select id from k1)), array['dana@example.com', 'Dana'], 'Dana''s contact is left as it was');
set local role service_role;
select is((select public.partner_documents_read((select code from fx), pg_temp.h('s4')) -> 'w9' ->> 'state'), 'to_sign', 'Sam has his own W-9 to sign');
reset role;

-- Meridian is switched to earning commission: the W-9 step appears
select pg_temp.as((select m from fx));
select public.partner_set_commission((select a from fx), (select p2 from fx), true);
reset role;
set local role service_role;
select is((select public.partner_documents_read((select code from fx), pg_temp.h('s2')) -> 'w9' ->> 'state'), 'not_sent', 'turning it on shows the W-9 step');
reset role;

select * from finish();
rollback;
