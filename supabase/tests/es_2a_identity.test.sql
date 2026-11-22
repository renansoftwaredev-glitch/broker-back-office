begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(43);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (see signing_expire_batch).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task ES-2a (item 8): signer identity, an access code the sender gives or an emailed code, checked per link before the document opens.
-- Fixtures (superuser; rolled back at the end): M owner and T staff of client A; Ann a contact with an email; cA a stored contract PDF.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com', '{"full_name": "Mia Owner"}'),
  ('55555555-5555-5555-5555-555555555555', 'tia@example.com', '{}');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at, timezone) select id, 'A', now() - interval '1 day', 'America/Chicago' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '55555555-5555-5555-5555-555555555555' from clients c;
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid() from clients c;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients) as a, (select id from contacts) as ann, (select id from vault_documents) as ca,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '55555555-5555-5555-5555-555555555555'::uuid as t;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.send() returns bigint language sql as $$
  select public.signing_create_from_template((select a from fx), (select id from public.signing_templates), (select ann from fx), null,
                                             now() + interval '30 days 1 minute', null, true);
$$;
create function pg_temp.signer(p_request bigint) returns bigint language sql as $$ select id from public.signing_signers where request_id = p_request and position = 1 $$;
-- a code as the server hashes it here: any 32 bytes stand in for the scrypt output
create function pg_temp.try(p_request bigint, p_link text, p_code text, p_session text default 'browser-1') returns text language sql as $$
  select public.signing_identity_try((select a from fx), pg_temp.signer(p_request), sha256(convert_to(p_link, 'UTF8')), sha256(convert_to(p_code, 'UTF8')),
                                     sha256(convert_to(p_session, 'UTF8')), '203.0.113.9', 'Browser');
$$;
create function pg_temp.state(p_request bigint, p_link text, p_session text default 'browser-1') returns jsonb language sql as $$
  select public.signing_identity_state((select a from fx), pg_temp.signer(p_request), sha256(convert_to(p_link, 'UTF8')), sha256(convert_to(p_session, 'UTF8')));
$$;
create function pg_temp.code(p_request bigint, p_link text, p_code text) returns jsonb language sql as $$
  select public.signing_code_message_begin((select a from fx), pg_temp.signer(p_request), sha256(convert_to(p_link, 'UTF8')), '\x00112233445566778899aabbccddeeff',
                                           sha256(convert_to(p_code, 'UTF8')), 'Your code', 'Your code is [code]');
$$;
grant execute on function pg_temp.send(), pg_temp.signer(bigint), pg_temp.try(bigint, text, text, text), pg_temp.state(bigint, text, text),
  pg_temp.code(bigint, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------- the sender's choice

select pg_temp.as((select m from fx));
select public.signing_template_save((select a from fx), null, 'Order form', 'Order form', (select ca from fx), sha256('orig'::bytea), 1,
  '[{"position": 1, "role": "Client", "signer": "contact"}]', 30, 3,
  '[{"signer_position": 1, "kind": "signature", "page": 1, "x": 0.1, "y": 0.8, "w": 0.3, "h": 0.05, "required": true}]', true);
select pg_temp.as((select t from fx));
create temp table q1 as select pg_temp.send() as id;
grant select on q1 to authenticated, service_role;
reset role;
update signing_signers set token_hash = sha256('link-1'::bytea) where request_id = (select id from q1);
create temp table k as select '00112233445566778899aabbccddeeff'::text as salt, encode(sha256('1234'::bytea), 'hex') as hash;
grant select on k to authenticated, service_role;
select pg_temp.as((select t from fx), 'aal1');
select throws_ok($$select public.signing_identity_set((select a from fx), (select id from q1), jsonb_build_array(jsonb_build_object('position', 1, 'check', 'email_code')))$$,
  '42501', null, 'choosing a check needs MFA');
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_identity_set((select a from fx), (select id from q1), jsonb_build_array(jsonb_build_object('position', 1, 'check', 'email_code')))$$,
  'SG005', null, '... and only the sender chooses it');
select pg_temp.as((select t from fx));
select throws_ok($$select public.signing_identity_set((select a from fx), (select id from q1), '[{"position": 1, "check": "access_code"}]')$$, '22023', null,
  'an access code comes with its salt and hash');
select throws_ok($$select public.signing_identity_set((select a from fx), (select id from q1), jsonb_build_array(jsonb_build_object('position', 1, 'check', 'access_code', 'salt', (select salt from k), 'hash', (select hash from k), 'code', '1234')))$$,
  '22023', null, '... and never the code itself');
select throws_ok($$select public.signing_identity_set((select a from fx), (select id from q1), jsonb_build_array(jsonb_build_object('position', 2, 'check', 'email_code')))$$,
  '22023', null, 'a check is for a signer of the request');
select is(public.signing_identity_set((select a from fx), (select id from q1), jsonb_build_array(jsonb_build_object('position', 1, 'check', 'access_code', 'salt', (select salt from k), 'hash', (select hash from k)))),
  1, 'the sender gives signer 1 an access code');
reset role;
select is((select after::text from audit_log where action = 'signing.identity_set' and object_id = (select id from q1)::text), '{"checks": [{"check": "access_code", "position": 1}]}',
  '... audited by kind, without the salt or the hash');
select is((select count(*) from information_schema.role_table_grants where table_schema = 'private' and table_name = 'signing_identities'
           and grantee in ('anon', 'authenticated', 'service_role')), 0::bigint, 'no API role reads the checks table');
select ok(not has_function_privilege('authenticated', 'public.signing_identity_state(bigint, bigint, bytea, bytea)', 'execute')
          and not has_function_privilege('authenticated', 'public.signing_identity_try(bigint, bigint, bytea, bytea, bytea, text, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.signing_code_message_begin(bigint, bigint, bytea, bytea, bytea, text, text)', 'execute')
          and not has_function_privilege('anon', 'public.signing_identity_try(bigint, bigint, bytea, bytea, bytea, text, text)', 'execute'),
  'only the server reads a check or tries a code');

-- ---------------------------------------------------------------- an access code: tries and the lock

set local role service_role;
select is(pg_temp.state((select id from q1), 'link-1'),
  jsonb_build_object('check', 'access_code', 'passed', false, 'locked', false, 'code_live', false, 'demo', false, 'salt', (select salt from k), 'tries_left', 5),
  'the link starts unchecked, with the salt to hash a typed code and 5 tries');
select is(pg_temp.try((select id from q1), 'link-1', '9999'), 'wrong', 'a wrong code is refused');
select pg_temp.try((select id from q1), 'link-1', '9999') from generate_series(1, 3);
select is((pg_temp.state((select id from q1), 'link-1') ->> 'tries_left')::int, 1, '... and counted: 1 try left after 4');
select is(pg_temp.try((select id from q1), 'link-1', '9999'), 'locked', 'the 5th wrong code locks the link');
select is(pg_temp.try((select id from q1), 'link-1', '1234'), 'locked', '... so even the right code no longer opens it');
select is((pg_temp.state((select id from q1), 'link-1') ->> 'locked')::boolean, true, '... and the page reads it locked');
reset role;
select is((select string_agg(kind, ',' order by id) from signing_events where signer_id = pg_temp.signer((select id from q1)) and kind like 'identity%'),
  'identity_failed,identity_failed,identity_failed,identity_failed,identity_failed,identity_locked', 'each wrong code is an event, and so is the lock');
select is((select ip || ':' || (detail ->> 'tries') from signing_events where signer_id = pg_temp.signer((select id from q1)) and kind = 'identity_failed' order by id desc limit 1),
  '203.0.113.9:5', '... with the address and the count');
update signing_signers set token_hash = sha256('link-2'::bytea) where request_id = (select id from q1); -- Send again: a new link
set local role service_role;
select is(pg_temp.state((select id from q1), 'link-2') - 'salt', '{"check": "access_code", "passed": false, "locked": false, "code_live": false, "demo": false, "tries_left": 5}'::jsonb,
  'a new link starts fresh: unlocked, 5 tries');
select throws_ok($$select pg_temp.try((select id from q1), 'link-1', '1234')$$, 'SG005', null, 'the old link tries nothing');
select is(pg_temp.try((select id from q1), 'link-2', '1234'), 'passed', 'the right code passes');
select is((pg_temp.state((select id from q1), 'link-2') ->> 'passed')::boolean, true, '... for the browser that typed it');
select is((pg_temp.state((select id from q1), 'link-2', 'browser-2') ->> 'passed')::boolean, false, '... not for another browser');
reset role;
select is((select detail ->> 'check' from signing_events where signer_id = pg_temp.signer((select id from q1)) and kind = 'identity_passed'), 'access_code',
  'passing is an event that says which check');
update private.signing_identities set session_expires_at = now() - interval '1 second' where signer_id = pg_temp.signer((select id from q1));
set local role service_role;
select is((pg_temp.state((select id from q1), 'link-2') ->> 'passed')::boolean, false, 'a pass lasts a bounded time');
reset role;

-- ---------------------------------------------------------------- an emailed code

select pg_temp.as((select t from fx));
create temp table q2 as select pg_temp.send() as id;
grant select on q2 to authenticated, service_role;
select public.signing_identity_set((select a from fx), (select id from q2), '[{"position": 1, "check": "email_code"}]');
reset role;
update signing_signers set token_hash = sha256('link-3'::bytea) where request_id = (select id from q2);
set local role service_role;
select is(pg_temp.try((select id from q2), 'link-3', '123456'), 'no_code', 'with no code emailed yet, nothing is tried');
select is((select (m ->> 'go') || ':' || (m ->> 'to') from pg_temp.code((select id from q2), 'link-3', '123456') m), 'true:ann@example.com', 'a code is emailed to the signer');
select is((select m ->> 'reason' from pg_temp.code((select id from q2), 'link-3', '654321') m), 'TOO_SOON', '... at most one a minute');
select is((select body from messages where kind = 'signing_code'), 'Your code is [code]', 'the stored email is the copy without the code');
select lives_ok($$select public.signing_code_message_finish((select a from fx), pg_temp.signer((select id from q2)), (select id from messages where kind = 'signing_code'), 'prov-1', null)$$,
  'the email went');
select is((pg_temp.state((select id from q2), 'link-3') ->> 'code_live')::boolean, true, '... so a code is live');
select is(pg_temp.try((select id from q2), 'link-3', '000000'), 'wrong', 'a wrong code is refused');
select is(pg_temp.try((select id from q2), 'link-3', '123456'), 'passed', 'the emailed code passes');
select is(pg_temp.try((select id from q2), 'link-3', '123456', 'browser-2'), 'no_code', '... once');
reset role;
update private.signing_identities set code_sent_at = now() - interval '2 minutes' where signer_id = pg_temp.signer((select id from q2));
set local role service_role;
select pg_temp.code((select id from q2), 'link-3', '222222');
reset role;
update private.signing_identities set code_expires_at = now() - interval '1 second' where signer_id = pg_temp.signer((select id from q2));
set local role service_role;
select is(pg_temp.try((select id from q2), 'link-3', '222222'), 'no_code', 'a code is good for 10 minutes only');
reset role;
update private.signing_identities set code_sent_at = now() - interval '2 minutes', codes_sent = 5 where signer_id = pg_temp.signer((select id from q2));
set local role service_role;
select is((select m ->> 'reason' from pg_temp.code((select id from q2), 'link-3', '333333') m), 'TOO_MANY', 'at most 5 codes a link');
reset role;
select is((select string_agg(kind, ',' order by id) from signing_events where signer_id = pg_temp.signer((select id from q2)) and kind in ('code_sent', 'identity_passed')),
  'code_sent,identity_passed', 'the code sent and the pass are events');
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo', 'hvac' from clients;
update signing_signers set token_hash = sha256('link-4'::bytea) where request_id = (select id from q2);
set local role service_role;
select is((select m ->> 'go' from pg_temp.code((select id from q2), 'link-4', '444444') m), 'false', 'a typed demo client emails no code');
reset role;
select is((select kind from signing_events where signer_id = pg_temp.signer((select id from q2)) order by id desc limit 1), 'code_not_sent', '... and says so');
delete from demo_prospects;

-- ---------------------------------------------------------------- defaults and hand-offs

insert into signing_requests (client_id, contact_id, title, source, original_document_id, original_sha256, page_count, purpose)
  select a, ann, 'Business funding application', 'upload', ca, sha256('app'::bytea), 1, 'funding_application' from fx;
insert into signing_signers (client_id, request_id, position, contact_id, name, email)
  select a, (select id from signing_requests where purpose = 'funding_application'), 1, ann, 'Ann Lee', 'ann@example.com' from fx;
select is((select check_kind from private.signing_identities i join signing_signers s on s.id = i.signer_id join signing_requests r on r.id = s.request_id
           where r.purpose = 'funding_application'), 'email_code', 'a funding application''s signer gets an emailed code by default');
update signing_requests set sent_by = (select t from fx) where purpose = 'funding_application';
select pg_temp.as((select t from fx));
select throws_ok($$select public.signing_identity_set((select a from fx), (select id from signing_requests where purpose = 'funding_application'), '[{"position": 1, "check": "none"}]')$$,
  '22023', null, '... which the sender cannot take off');
reset role;
update signing_signers set email = 'bo@example.com', name = 'Bo' where request_id = (select id from q1); -- a hand-off
select is((select check_kind || ':' || (access_hash is null)::text from private.signing_identities where signer_id = pg_temp.signer((select id from q1))), 'email_code:true',
  'a place handed on swaps the access code for an emailed code');
select pg_temp.as((select t from fx));
select is(public.signing_identity_set((select a from fx), (select id from q1), '[{"position": 1, "check": "none"}]'), 0, 'the sender can take a check off');
reset role;
set local role service_role;
select is(pg_temp.state((select id from q1), 'link-2'), '{"check": "none"}'::jsonb, '... and the link alone opens it');
reset role;

select * from finish();
rollback;
