begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(130);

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

-- Vault database (Funding Task 7, spec §6): metadata in public, wrapped keys and value ciphertext in private.vault_secrets, vault_open
-- with the vault power, a reason and MFA in this sign-in (C490: no 5-minute window), logged before anything is returned; retention dates.
-- Fixtures (superuser; rolled back at the end). Agency 1 has client A, agency 2 has client C.
-- M  = owner of agency 1   D = admin of agency 1   S = staff (assigned to A, no grant)   G = staff (assigned to A, vault grant on A)
-- M2 = owner of agency 2
-- On A: contact cA with an open deal, a bank statement on that deal and cA's SSN (each with its secret row); contact "solo" with no deal.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.n, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
-- S and G on A; G also on B, where G holds no grant
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.u::uuid
  from clients c, (values ('A', '44444444-4444-4444-4444-444444444444'), ('A', '66666666-6666-6666-6666-666666666666'),
                          ('B', '66666666-6666-6666-6666-666666666666')) u (n, u)
  where c.name = u.n;
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'vault' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into contacts (client_id, first_name) select id, 'solo' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind)
  select p.client_id, p.id, v.k, v.k, v.k from pipelines p, (values ('open'), ('won')) v (k);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, c.id, 'deal'
  from pipelines p
  join pipeline_stages s on s.pipeline_id = p.id and s.kind = 'open'
  join contacts c on c.client_id = p.client_id and c.first_name like 'c_';
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.contact_id, o.id, 'bank_statement', 'bank-statement-1.pdf', 'application/pdf', 1000, 'stored', 'staff', '2026-10-01',
         o.client_id || '/' || gen_random_uuid()
  from opportunities o join clients c on c.id = o.client_id where c.name = 'A';
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'tax_return', 'tax-return-1.pdf', 'application/pdf', 10, 'stored', 'staff', id || '/' || gen_random_uuid() from clients where name = 'B';
insert into vault_values (client_id, contact_id, kind, last4, received_on)
  select client_id, id, 'ssn', '6789', '2026-10-01' from contacts where first_name = 'cA';
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01aa', 'v1' from vault_documents;
insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
  select client_id, id, '\x01bb', '\x01cc', 'v1' from vault_values;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'cA') as ca,
  (select id from contacts where first_name = 'solo') as solo,
  (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'A') as deal,
  (select s.id from pipeline_stages s join clients c on c.id = s.client_id where c.name = 'A' and s.kind = 'won') as won,
  (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'A') as doc,
  (select d.storage_path from vault_documents d join clients c on c.id = d.client_id where c.name = 'A') as doc_path,
  (select d.id from vault_documents d join clients c on c.id = d.client_id where c.name = 'B') as docb,
  (select id from vault_values) as val;
grant select on fx to authenticated;

-- as(user, mfa_age): aal2 claims whose amr says TOTP was verified mfa_age seconds ago (the password a while before), and role
-- authenticated. `reset role` afterwards keeps the claims for superuser checks.
create function pg_temp.as(p_user uuid, p_mfa_age int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2', 'amr', json_build_array(
    json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - p_mfa_age),
    json_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint - 3600)))::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- the newest access log row, as superuser (staff cannot read the log)
create function pg_temp.last_log() returns text language sql as $$
  select concat(l.user_id, ':', l.item_kind, ':', l.action, ':', l.reason, ':', l.refusal) from public.vault_access_log l order by l.id desc limit 1
$$;

-- ---------------------------------------------------------------- owner M, MFA verified 60 s ago
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 60); end $$;

select is((select (vault_open('document', (select doc from fx), 'review', null) ->> 'ok')), 'true', 'an owner with fresh MFA and a reason opens a document');
select is((select action from vault_access_log order by id desc limit 1), 'download', 'the log row exists before anything is returned');
select is(
  (select (r - 'wrapped_key') || jsonb_build_object('wrapped_key', encode(decode(r ->> 'wrapped_key', 'base64'), 'hex'))
   from (select vault_open('document', (select doc from fx), 'submission', 'Lender X') as r) x),
  jsonb_build_object('ok', true, 'storage_path', (select doc_path from fx), 'wrapped_key', '01aa', 'kek_version', 'v1', 'class', 'bank_statement'),
  'a document opens to its storage path, its wrapped key in base64, the KEK version and its class (the seal context, FR19)');
select is((select vault_open('value', (select val from fx), 'other', null) ->> 'code'), 'REASON', 'an open without a reason is refused and logged');
select is((select refusal from vault_access_log order by id desc limit 1), 'REASON', '... with its refusal code');
select is((select vault_open('value', (select val from fx), 'other', '   ') ->> 'code'), 'REASON', 'Other with blank text is refused');
select is((select vault_open('value', (select val from fx), 'because', null) ->> 'code'), 'REASON', 'a reason not on the list is refused');
select is((select vault_open('value', (select val from fx), 'other', repeat('x', 201)) ->> 'code'), 'REASON', 'a reason text over 200 characters is refused, not raised');
select is((select vault_open('value', (select val from fx), 'other', 'client SSN 123-45-6789') ->> 'code'), 'REASON', 'a reason text holding an SSN is refused');
select is((select string_agg(coalesce(reason_text, '-'), ',' order by id) from vault_access_log), '-,Lender X,-,-,-,-,-', '... and a refused reason text is not stored');
select is((select vault_open('document', -1, 'review', null)), '{"ok": false, "code": "NO_ACCESS"}'::jsonb, 'an item that does not exist is NO_ACCESS');
select is((select count(*) from vault_access_log), 7::bigint, '... with no log row (no client to log it against); every other open wrote one');

-- API roles and the private table
select throws_ok($$select * from private.vault_secrets$$, '42501', null, 'no API role can read vault_secrets');
select throws_ok($$update vault_access_log set reason = 'review'$$, '42501', null, 'the access log cannot be updated or deleted, even by an owner');
select throws_ok($$delete from vault_access_log$$, '42501', null, '... nor deleted');
select throws_ok($$insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path) select a, 'identity', 'x', 'application/pdf', 1, 'stored', 'staff', 'p' from fx$$, '42501', null, 'documents are written only through functions');
select throws_ok($$update vault_values set last4 = '0000'$$, '42501', null, 'values are written only through functions');
select throws_ok($$update vault_documents set legal_hold = false$$, '42501', null, 'a legal hold is not changed in place');

-- ---------------------------------------------------------------- owner M: C490 (EN779) the code once per sign-in session; then without MFA
-- An aal2 token with a TOTP entry opens however old the code is (the 300-second window is gone); every open is still logged.
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 600); end $$;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'ok'), 'true', 'an open 10 minutes after the code opens: the code is needed once per sign-in (C490)');
select is(pg_temp.last_log(), '11111111-1111-1111-1111-111111111111:document:download:review:', '... and is logged with the person and the reason (and the time)');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 8 * 3600); end $$;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'ok'), 'true', '8 hours after the code it still opens');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 301); end $$;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'ok'), 'true', '... as 301 seconds after does (the old 5-minute line is gone)');
-- a fresh TOTP entry in an aal1 token, and an aal2 token with no TOTP entry
reset role;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "11111111-1111-1111-1111-111111111111", "aal": "aal1"}';
set local role authenticated;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'a session without MFA (aal1) has no vault power');
reset role;
-- QF-3 fix round 1 (Minor 3): "inside" is membership, whatever the token, so a member's password-only or signed-out try is in their own
-- agency's log (a stolen password shows); someone outside the client's agency still leaves nothing (below)
select is(pg_temp.last_log(), '11111111-1111-1111-1111-111111111111:document:failed_attempt::NO_ACCESS', '... and the member''s password-only try is in their agency''s log');
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "a0000000-0000-4000-8000-0000000000dd", "aal": "aal2", "amr": [{"method": "totp", "timestamp": 1}]}';
set local role authenticated;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'a signed-out token has no vault power');
reset role;
select is(pg_temp.last_log(), '11111111-1111-1111-1111-111111111111:document:failed_attempt::NO_ACCESS', '... and the member''s try with it is logged too');
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "11111111-1111-1111-1111-111111111111", "aal": "aal2", "amr": [{"method": "password", "timestamp": 1}]}';
set local role authenticated;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'STEP_UP', 'an aal2 token with no TOTP entry is STEP_UP');

-- ---------------------------------------------------------------- staff S (assigned, no grant), fresh MFA
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'staff without the vault grant is refused and the attempt is logged');
select is((select count(*) from vault_documents), 1::bigint, 'staff see the metadata');
select is((select last4 from vault_values), '6789', 'staff see the last four digits only');
select is((select count(*) from vault_access_log), 0::bigint, 'staff do not read the access log');
reset role;
select is(pg_temp.last_log(), '44444444-4444-4444-4444-444444444444:document:failed_attempt::NO_ACCESS', '... and the refusal is in the log, without the reason (M2)');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
select is((select vault_open('document', (select doc from fx), 'other', 'Lender X') ->> 'code'), 'NO_ACCESS', 'staff without the grant stating Other with a text are refused');
reset role;
select ok((select reason is null and reason_text is null from vault_access_log order by id desc limit 1), '... and the log keeps neither the reason nor its text (M2)');

-- ---------------------------------------------------------------- staff G (vault grant on A), fresh MFA
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 60); end $$;
select is((select vault_open('value', (select val from fx), 'client_request', null) ->> 'ok'), 'true', 'staff with the vault grant reveal a value');
select is(
  (select (r - 'wrapped_key' - 'ciphertext') || jsonb_build_object('wrapped_key', encode(decode(r ->> 'wrapped_key', 'base64'), 'hex'), 'ciphertext', encode(decode(r ->> 'ciphertext', 'base64'), 'hex'))
   from (select vault_open('value', (select val from fx), 'review', null) as r) x),
  jsonb_build_object('ok', true, 'ciphertext', '01cc', 'wrapped_key', '01bb', 'kek_version', 'v1', 'client_id', (select a from fx), 'contact_id', (select ca from fx), 'kind', 'ssn'),
  'a value opens to its ciphertext and wrapped key in base64, the KEK version, and its client, contact and kind (the seal context, FR19)');
reset role;
select is(pg_temp.last_log(), '66666666-6666-6666-6666-666666666666:value:reveal:review:', 'a reveal is logged with its reason');
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 60); end $$;
select is((select vault_open('document', (select docb from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'a vault grant on A does not reach B, where G is assigned without one');
reset role;

-- ---------------------------------------------------------------- M2 (owner of agency 2) on A's document
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 60); end $$;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'another agency cannot open');
reset role;
select is((select count(*) from vault_access_log where user_id = '22222222-2222-2222-2222-222222222222'), 0::bigint,
  '... and nothing is written to that client''s log: an outsider''s try is not the client''s business (SA3)');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
select is((select vault_open('document', (select docb from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'staff of the agency not assigned to B are refused B''s file');
reset role;
select is((select count(*) from vault_access_log where item_id = (select docb from fx) and item_kind = 'document' and user_id = '44444444-4444-4444-4444-444444444444'), 0::bigint,
  '... with no log row either (they do not reach B)');

-- ---------------------------------------------------------------- SA3 (QF-3): a per-user cap on failed opens, 20 an hour [A]
-- Past the cap a refused open answers TOO_MANY and writes no row, so nobody can flood a log; a good open still opens and is logged.
create temp table tries (n int, code text);
grant all on tries to authenticated;
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
do $$ begin for i in 1..30 loop insert into tries values (i, (select vault_open('document', (select doc from fx), 'review', null) ->> 'code')); end loop; end $$;
reset role;
select is((select count(*) from vault_access_log where user_id = '44444444-4444-4444-4444-444444444444' and action = 'failed_attempt'), 20::bigint,
  'staff without the grant: their refused opens of A are logged, 20 in an hour');
select is((select string_agg(distinct code, ',') from tries), 'NO_ACCESS,TOO_MANY', '... the tries past that answer TOO_MANY');
select is((select min(n) from tries where code = 'TOO_MANY'), 19, '... from the 21st refusal on (2 were logged above)');
insert into vault_access_log (client_id, user_id, item_kind, item_id, action, refusal)
  select a, '11111111-1111-1111-1111-111111111111', 'document', doc, 'failed_attempt', 'REASON' from fx, generate_series(1, 20);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 60); end $$;
select is((select vault_open('document', (select doc from fx), 'because', null) ->> 'code'), 'TOO_MANY', 'an owner at the cap: a refused open answers TOO_MANY');
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'ok'), 'true', '... while a good open still opens');
reset role;
select is(pg_temp.last_log(), '11111111-1111-1111-1111-111111111111:document:download:review:', '... and is logged');
update vault_access_log set created_at = now() - interval '61 minutes' where action = 'failed_attempt' and user_id in ('11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'refusals older than an hour do not count');
reset role;
select is(pg_temp.last_log(), '44444444-4444-4444-4444-444444444444:document:failed_attempt::NO_ACCESS', '... and the refusal is logged again');

-- ---------------------------------------------------------------- uploads by staff S (any member uploads)
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
create temp table up as select * from vault_document_begin((select a from fx), (select ca from fx), (select deal from fx), 'bank_statement', 'application/pdf', 2048, '\x01dd', 'v1');
select is((select file_name from up), 'bank-statement-2.pdf', 'an upload is named by its class and number on the deal, never by the file''s own name');
select ok((select storage_path ~ ('^' || (select a from fx) || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') from up), 'its storage path is <client id>/<uuid>');
create temp table letter as select * from vault_document_begin((select a from fx), (select solo from fx), null, 'dispute_letter', 'text/plain', 10, '\x01ee', 'v1');
select is((select file_name from letter), 'dispute-letter-1.txt', 'a dispute letter is plain text and named .txt');
select is(
  (select string_agg(m.mime || '>' || split_part(f.file_name, '.', 2), ',' order by m.mime)
   from (values ('image/jpeg'), ('image/png'), ('image/heic')) m (mime),
        lateral vault_document_begin((select a from fx), (select solo from fx), null, 'identity', m.mime, 10, '\x01ff', 'v1') f),
  'image/heic>heic,image/jpeg>jpg,image/png>png', 'the extension comes from the type, never from the client');
select throws_ok($$select vault_document_begin((select a from fx), null, null, 'bank_statement', 'text/plain', 10, '\x01', 'v1')$$, '23514', null, 'plain text is for dispute letters only');
select throws_ok($$select vault_document_begin((select a from fx), null, null, 'bank_statement', 'text/html', 10, '\x01', 'v1')$$, '22023', null, 'a type not on the list is refused');
select throws_ok($$select vault_document_begin((select a from fx), null, null, 'bank_statement', 'application/pdf', 26214401, '\x01', 'v1')$$, '23514', null, 'a file over 25 MiB is refused');
select throws_ok($$select vault_document_begin((select c from fx), null, null, 'bank_statement', 'application/pdf', 10, '\x01', 'v1')$$, '42501', null, 'staff cannot upload to a client they do not reach');
select throws_ok($$select vault_document_begin((select a from fx), null, null, 'bank_statement', 'application/pdf', 10, '\x01', '../v1')$$, '23514', null, 'a KEK version is v and a number (M4)');
select is((select status from vault_documents where id = (select id from up)), 'pending', 'a begun upload is pending');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 60); end $$;
select throws_ok($$select vault_document_complete((select id from up))$$, '42501', null, 'another agency cannot complete an upload');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
select lives_ok($$select vault_document_complete((select id from up))$$, 'the uploader completes it');
select lives_ok($$select vault_document_complete((select id from letter))$$, '... and the letter');
select is((select status || ':' || (received_on = current_date) from vault_documents where id = (select id from up)), 'stored:true', '... and it is stored, received today');
select throws_ok($$select vault_document_complete((select id from up))$$, '42501', null, 'a stored upload cannot be completed again');
reset role;
select is(
  (select count(*) from private.vault_secrets s join up on s.document_id = up.id where s.wrapped_key = '\x01dd' and s.ciphertext is null),
  1::bigint, 'the upload''s wrapped key is in the private table');
select is(pg_temp.last_log(), '44444444-4444-4444-4444-444444444444:document:upload::', 'every upload is logged');

-- values: any member saves a new one; replacing a stored one needs the vault power (FR20)
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
create temp table itin as select vault_value_set((select a from fx), (select solo from fx), 'itin', '1234', '\x0101', '\x0102', 'v1') as id;
select throws_ok($$select vault_value_set((select a from fx), (select solo from fx), 'itin', '5678', '\x0201', '\x0202', 'v1')$$, 'CR007', null,
  'staff without the vault grant cannot replace a stored value (FR20)');
select throws_ok($$select vault_value_set((select a from fx), (select solo from fx), 'ssn', '12', '\x01', '\x01', 'v1')$$, '23514', null, 'last4 is four digits');
reset role;
select is((select encode(ciphertext, 'hex') || ':' || encode(wrapped_key, 'hex') from private.vault_secrets where value_id = (select id from itin)), '0101:0102', '... and the stored value is unchanged');
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 60); end $$;
select is((select vault_value_set((select a from fx), (select solo from fx), 'itin', '5678', '\x0201', '\x0202', 'v1')), (select id from itin), 'staff with the vault grant replace it in place');
select is((select last4 from vault_values where id = (select id from itin)), '5678', '... with the new last four');
reset role;
select is(
  (select string_agg(action, ',' order by id) from vault_access_log where item_kind = 'value' and item_id = (select id from itin)),
  'upload,replace', 'the first save is an upload, the replace a replace');
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 60); end $$;
select lives_ok($$select vault_value_set((select a from fx), (select solo from fx), 'itin', '4321', '\x0301', '\x0302', 'v1')$$, 'an admin replaces it too');
reset role;
select is((select encode(ciphertext, 'hex') || ':' || encode(wrapped_key, 'hex') from private.vault_secrets where value_id = (select id from itin)), '0301:0302', 'the secret row holds the newest ciphertext and key');
-- disposed (as the daily job will: the secret deleted, disposed_at set): any member stores it again
update vault_values set disposed_at = now() where id = (select id from itin);
delete from private.vault_secrets where value_id = (select id from itin);
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
select lives_ok($$select vault_value_set((select a from fx), (select solo from fx), 'itin', '1111', '\x0401', '\x0402', 'v1')$$, 'after disposal, staff store the value again');
reset role;
select is(
  (select (v.disposed_at is null)::text || ':' || encode(s.ciphertext, 'hex') from vault_values v join private.vault_secrets s on s.value_id = v.id where v.id = (select id from itin)),
  'true:0401', '... as a live value');

-- ---------------------------------------------------------------- retention (superuser: private.* is not reachable as authenticated, FC2)
select is(private.vault_retain_until('bank_statement', '2026-10-09'), '2028-10-09'::date, 'statements: 2 years after last use');
select is(private.vault_retain_until('lender_disclosure', '2026-10-09'), '2030-10-09'::date, 'disclosures: 4 years');
select is(private.vault_retain_until('consent_record', '2026-10-09'), '2031-10-09'::date, 'consents: 5 years');
select is(private.vault_retain_until('lender_agreement', '2026-10-09'), null, 'lender agreements: none until the agreement ends');
select is(private.vault_retain_until('contract', '2026-10-09'), null, 'contracts: none, kept until the client is deleted (Task 84a)');
select ok((select retain_until is null from vault_documents where id = (select doc from fx)), 'an open deal''s statement has no disposal date yet');
select ok((select retain_until is null from vault_values where id = (select val from fx)), '... nor the SSN of its contact');
-- FR2: a document with no deal counts from the contact's deals, else from the day it was received
select is((select retain_until from vault_documents where id = (select id from letter)), (current_date + interval '5 years')::date, 'a letter of a contact with no deal: 5 years after it was received (FR2)');
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select a, ca, 'credit_report', 'credit-report-1.pdf', 'application/pdf', 10, 'stored', 'staff', '2026-10-01', a || '/' || gen_random_uuid() from fx;
select ok((select retain_until is null from vault_documents where file_name = 'credit-report-1.pdf'), 'a document of a contact with an open deal has no disposal date (FR2)');

-- the owner closes the deal (a member fires the trigger)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 60); end $$;
update opportunities set stage_id = (select won from fx), status = 'won', closed_at = '2026-10-09 12:00+00' where id = (select deal from fx);
select is((select retain_until from vault_documents where id = (select doc from fx)), '2028-10-09'::date, 'closing the deal starts the 2-year clock');
select is((select retain_until from vault_values where id = (select val from fx)), '2028-10-09'::date, '... for its contact''s SSN');
select is((select retain_until from vault_documents where file_name = 'credit-report-1.pdf'), '2028-10-09'::date, '... and for its contact''s documents with no deal (FR2)');
update opportunities set stage_id = (select s.id from pipeline_stages s where s.client_id = (select a from fx) and s.kind = 'open'), status = 'open', closed_at = null
  where id = (select deal from fx);
select ok((select bool_and(retain_until is null) from vault_documents where contact_id = (select ca from fx)), 'reopening the deal clears the dates again');
reset role;
update vault_documents set retain_until = '2000-01-01' where id = (select doc from fx);
update opportunities set status = status, name = 'renamed' where id = (select deal from fx);
select is((select retain_until from vault_documents where id = (select doc from fx)), '2000-01-01'::date,
  'a deal update that leaves status, close date and contact alone recomputes nothing (M3)');

-- ---------------------------------------------------------------- bursts (21 downloads by one user in one hour; 20 by another)
reset role;
insert into vault_access_log (client_id, user_id, item_kind, item_id, action)
  select a, u.u::uuid, 'document', doc, 'download'
  from fx, (values ('77777777-7777-7777-7777-777777777777', 21), ('88888888-8888-8888-8888-888888888888', 20)) u (u, n), generate_series(1, u.n);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 60); end $$;
select is((select count(*) from vault_open_bursts((select a from fx))), 1::bigint, 'more than 20 opens in an hour by one user is a burst');
select is((select user_id::text || ':' || opens from vault_open_bursts((select a from fx))), '77777777-7777-7777-7777-777777777777:21', '... and 20 is not');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
select is((select count(*) from vault_open_bursts((select a from fx))), 0::bigint, 'staff read no bursts (the log is for owners and admins)');

-- ---------------------------------------------------------------- legal hold
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 60); end $$;
select throws_ok($$select vault_legal_hold_set('document', (select doc from fx), true)$$, '42501', null, 'only owners set a legal hold');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 60); end $$;
select lives_ok($$select vault_legal_hold_set('value', (select val from fx), true)$$, 'an owner sets a legal hold');
select is(
  (select action || ':' || object_type || ':' || object_id || ':' || after::text from audit_log order by id desc limit 1),
  'vault.legal_hold:vault_value:' || (select val from fx) || ':{"legal_hold": true}', 'the hold is audited with ids only');
select is((select action from vault_access_log order by id desc limit 1), 'legal_hold', '... and in the access log');
select throws_ok($$select vault_value_set((select a from fx), (select ca from fx), 'ssn', '0000', '\x01', '\x01', 'v1')$$, '55000', null, 'a held value cannot be replaced');
select throws_ok($$delete from contacts where id = (select ca from fx)$$, '55000', null, 'a contact with a held value cannot be deleted');
select lives_ok($$select vault_legal_hold_set('value', (select val from fx), false)$$, 'an owner lifts the hold');
-- FR21: deleting a contact with a stored value destroys it, so it needs the vault power, and it is logged
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 60); end $$;
select throws_ok($$delete from contacts where id = (select ca from fx)$$, 'CR007', null, 'staff without the vault grant cannot delete a contact with a stored value (FR21)');
do $$ begin perform pg_temp.as('66666666-6666-6666-6666-666666666666', 60); end $$;
select lives_ok($$delete from contacts where id = (select ca from fx)$$, 'staff with the vault grant can');
reset role;
select is((select concat(user_id, ':', item_kind, ':', (item_id = (select val from fx))::text, ':', action) from vault_access_log order by id desc limit 1),
  '66666666-6666-6666-6666-666666666666:value:true:dispose', '... and the value''s destruction is logged with who did it (I3)');
select is((select count(*) from vault_values where id = (select val from fx)) + (select count(*) from private.vault_secrets where value_id = (select val from fx)),
  0::bigint, '... and its value and secret go with it');
select is((select count(*) from vault_documents where contact_id is null and class in ('bank_statement', 'credit_report')), 3::bigint, '... while its documents stay, unlinked');

-- ---------------------------------------------------------------- disposed
update vault_documents set status = 'disposed', disposed_at = now() where id = (select doc from fx);
delete from private.vault_secrets where document_id = (select doc from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 60); end $$;
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'DISPOSED', 'a disposed document is refused');
select is((select refusal from vault_access_log order by id desc limit 1), 'DISPOSED', '... and the attempt is logged');

-- ---------------------------------------------------------------- a legal hold survives a client or document delete (I2)
select lives_ok($$select vault_legal_hold_set('document', (select id from up), true)$$, 'an owner holds a document');
reset role; -- EN101: no member deletes a client row; the client-purge job does, as the database owner, and a hold stops it too
select throws_ok($$delete from clients where id = (select a from fx)$$, '55000', null, 'a client with a held document cannot be deleted, not even by the purge');
select throws_ok($$delete from vault_documents where id = (select id from up)$$, '55000', null, 'nor can anyone delete the held document itself');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 60); end $$;
select lives_ok($$select vault_legal_hold_set('document', (select id from up), false)$$, 'the owner lifts the hold');
-- FR22: a held value blocks the client delete, and the agency delete that would cascade to it
select lives_ok($$select vault_legal_hold_set('value', (select id from itin), true)$$, 'an owner holds a value');
reset role;
select throws_ok($$delete from clients where id = (select a from fx)$$, '55000', null, 'a client with a held value cannot be deleted (FR22)');
select throws_ok($$delete from agencies where id = (select agency_id from clients where id = (select a from fx))$$, '55000', null, '... nor its agency (FR22)');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 60); end $$;
select lives_ok($$select vault_legal_hold_set('value', (select id from itin), false)$$, 'the owner lifts that hold too');
-- a system delete (no member session): logged with no user
reset role;
set local request.jwt.claims = '';
delete from vault_documents where id = (select id from letter);
select is((select concat(item_kind, ':', (item_id = (select id from letter))::text, ':', action, ':', (user_id is null)::text) from vault_access_log order by id desc limit 1),
  'document:true:dispose:true', 'a document delete is logged as a disposal, with no user for the system (I3)');

-- ---------------------------------------------------------------- catalog
reset role;
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.vault_document_begin(bigint,bigint,bigint,text,text,integer,bytea,text,bigint)', 'public.vault_document_complete(bigint)',
                     'public.vault_legal_hold_set(text,bigint,boolean)', 'public.vault_open(text,bigint,text,text)', 'public.vault_open_bursts(bigint)',
                     'public.vault_value_set(bigint,bigint,text,text,bytea,bytea,text)']) f,
        unnest(array['anon', 'authenticated']) r),
  array[false, true, false, true, false, true, false, true, false, true, false, true], 'the vault functions are for authenticated only');
select is(
  (select string_agg(p.proname || ':' || p.prosecdef, ',' order by p.proname) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname like 'vault\_%' and p.proconfig @> array['search_path=""']),
  'vault_access_page:false,vault_callback_record:true,vault_dispose_claim:true,vault_dispose_due:true,vault_dispose_release:true,vault_document_begin:true,'
    || 'vault_document_complete:true,vault_legal_hold_set:true,vault_mark_disposed:true,vault_open:true,vault_open_bursts:false,vault_removals_done:true,vault_removals_due:true,'
    || 'vault_value_review_decide:true,vault_value_set:true', -- Task 92-11: the daily run's removal of listed files; F1-2a: the review's decision
  'the vault functions set an empty search_path; all are security definer but vault_open_bursts and vault_access_page (Task 36), which read the log as the caller');
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'private'::regnamespace and p.proname in ('mfa_fresh', 'vault_retain_until', 'vault_basis', 'vault_documents_retain', 'vault_values_retain',
                                                                     'vault_deal_retain', 'vault_values_guard_hold', 'vault_client_guard_hold')
     and p.proconfig @> array['search_path=""']
     and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
     and not has_function_privilege('service_role', p.oid, 'execute')),
  8::bigint, 'the private vault helpers and trigger functions set an empty search_path and no API role may call them');
select is(
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p
   where p.pronamespace = 'private'::regnamespace and p.prosecdef
     and p.proname in ('mfa_fresh', 'vault_retain_until', 'vault_basis', 'vault_documents_retain', 'vault_values_retain', 'vault_deal_retain', 'vault_values_guard_hold',
                       'vault_client_guard_hold')),
  'mfa_fresh,vault_client_guard_hold,vault_deal_retain,vault_documents_retain,vault_values_guard_hold,vault_values_retain',
  'mfa_fresh and the trigger functions are security definer (FC1)');
select is(has_schema_privilege('service_role', 'private', 'usage'), false, 'the service role has no usage on private (M7)');
select is(
  (select bool_or(has_function_privilege('service_role', f, 'execute'))
   from unnest(array['public.vault_document_begin(bigint,bigint,bigint,text,text,integer,bytea,text,bigint)', 'public.vault_document_complete(bigint)',
                     'public.vault_legal_hold_set(text,bigint,boolean)', 'public.vault_open(text,bigint,text,text)', 'public.vault_open_bursts(bigint)',
                     'public.vault_value_set(bigint,bigint,text,text,bytea,bytea,text)']) f),
  false, 'the service role executes no vault function (M7)');
select is((select public::text || ':' || file_size_limit || ':' || array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'vault'),
  'false:26215424:application/octet-stream', 'the vault bucket is private, 25 MiB plus 1 KiB, sealed bytes only (M5)');
select is((select count(*) from pg_policies where schemaname = 'storage' and (qual ilike '%vault%' or with_check ilike '%vault%')), 0::bigint, 'no storage policy opens the vault bucket');

-- a client delete takes its vault rows and secrets with it, but not its access log (M1). The caller has no vault power and A still holds
-- a live value: the delete guard lets a client cascade through (FR21 is for deleting a contact of a client that stays).
set local request.jwt.claims = '';
select ok(exists (select 1 from vault_values v join private.vault_secrets s on s.value_id = v.id where v.client_id = (select a from fx)), 'client A still holds a live value');
select lives_ok($$delete from clients where id = (select a from fx)$$, 'a client delete cascades through the vault, without the vault power');
select is(
  (select count(*) from private.vault_secrets where client_id = (select a from fx)) + (select count(*) from vault_documents where client_id = (select a from fx))
    + (select count(*) from vault_values where client_id = (select a from fx)),
  0::bigint, '... and leaves no vault row behind');
select ok((select count(*) from vault_access_log where client_id = (select a from fx)) > 0, 'the access log of a deleted client stays (M1)');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 60); end $$;
select is((select count(*) from vault_access_log where client_id = (select a from fx)), 0::bigint, '... and no member reads it');
reset role;

select * from finish();
rollback;
