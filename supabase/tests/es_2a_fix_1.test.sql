begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(50);

-- ES-2a fix round 1, item 3 (M2), on whatever the database holds before this file's fixtures: no funding signer still out lacks the
-- default emailed code (the backfill, and the insert trigger since)
select is((select count(*)::int from signing_signers s join signing_requests r on r.id = s.request_id
           left join private.signing_identities i on i.signer_id = s.id
           where r.purpose in ('funding_application', 'fee_agreement') and r.status in ('sent', 'viewed', 'partly_signed', 'expired')
             and s.status in ('waiting', 'sent', 'viewed', 'consented', 'expired') and i.signer_id is null),
  0, 'every funding signer still out has the emailed-code check');

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (see signing_expire_batch).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- ES-2a fix round 1 (EN995): item 1, the portal's emailed code before the sign press; item 2, no copy recipients on a funding document;
-- item 7, a copy email that failed or could not start can go again. Fixtures (superuser; rolled back at the end): owner M (aal2) of
-- agency 1. Client F (funding): Dee (dee@example.test) with an open deal and a live portal link (own hash 'own-Dee', a second token
-- 'own-Dee-2' of the same link) asking for the application. Client A: Ann's signed request with two copy recipients.
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'mia@example.com');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/New_York', v.p, now() - interval '400 days' from agencies a, (values ('F', 'funding'), ('A', null)) v (n, p);
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'F';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select p.client_id, p.id, 'new_application', 'New', 1, 'open' from pipelines p;
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, 'Test', lower(v.f) || '@example.test' from clients c join (values ('F', 'Dee'), ('A', 'Ann')) v (c, f) on v.c = c.name;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, 'Dee-file' from contacts k join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select o.client_id, o.contact_id, o.id, sha256('own-Dee'::bytea), now() + interval '14 days', now(), 'online_application' from opportunities o;
insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason)
  select client_id, id, sha256('own-Dee-2'::bytea), now() + interval '14 days', 'staff' from document_links;
insert into document_requests (client_id, link_id, kind, position, title) select client_id, id, 'application', 1, 'Review and sign your application' from document_links;
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, k.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid()
  from clients c join contacts k on k.client_id = c.id where c.name = 'A';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'A') as a,
       (select id from contacts where first_name = 'Dee') as dee, (select id from opportunities) as deal, (select id from document_links) as link,
       (select id from contacts where first_name = 'Ann') as ann, (select id from vault_documents) as ca,
       '11111111-1111-1111-1111-111111111111'::uuid as m;
grant select on fx to authenticated, service_role;

create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.state(p_token text, p_session text default 'browser-1') returns jsonb language sql as $$
  select public.link_identity_state((select f from fx), pg_temp.h(p_token), pg_temp.h(p_session))
$$;
create function pg_temp.code(p_token text, p_code text) returns jsonb language sql as $$
  select public.link_code_message_begin((select f from fx), pg_temp.h(p_token), '\x00112233445566778899aabbccddeeff', pg_temp.h(p_code), 'Your code', 'Your code is [code]')
$$;
create function pg_temp.try(p_token text, p_code text, p_session text default 'browser-1') returns text language sql as $$
  select public.link_identity_try((select f from fx), pg_temp.h(p_token), pg_temp.h(p_code), pg_temp.h(p_session), '203.0.113.9', 'Browser')
$$;
create function pg_temp.sign(p_doc bigint, p_answers text, p_session text default 'browser-1') returns jsonb language sql as $$
  select public.link_application_sign((select f from fx), pg_temp.h('own-Dee'), p_doc, pg_temp.h(p_answers), 2, null, pg_temp.h(p_session))
$$;
-- the staff's own upload of the composed PDF, as vault_document_begin and _complete leave it
create function pg_temp.upload() returns bigint language sql security definer as $$
  insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select f, dee, deal, 'contract', 'contract-9.pdf', 'application/pdf', 1000, 'stored', 'staff', m, f || '/' || gen_random_uuid() from fx
  returning id
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- item 1: grants

select is((select string_agg(f || ':' || r, ',' order by f, r)
           from unnest(array['public.link_identity_state(bigint, bytea, bytea)', 'public.link_identity_try(bigint, bytea, bytea, bytea, text, text)',
                             'public.link_code_message_begin(bigint, bytea, bytea, bytea, text, text)',
                             'public.link_code_message_finish(bigint, bigint, text, text, boolean)',
                             'public.link_application_sign(bigint, bytea, bigint, bytea, integer, bytea, bytea)',
                             'public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, integer, bytea)',
                             'public.signing_copy_unsent(bigint, bigint, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute') <> (r = 'service_role')),
  null, 'the portal''s code and signing definers, and the copy record, are the service role''s only');
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.signing_copy_retry(bigint, bigint)', 'execute'), ',' order by r)
           from unnest(array['anon', 'authenticated']) r),
  'anon:false,authenticated:true', 'Send the copy again is a member''s (never anon)');
select is((select string_agg(p.oid::regprocedure::text || ':' || r, ', ') from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
             and p.proname in ('link_identity_fresh', 'link_identity_passed', 'link_identity_record')),
  null, 'the private helpers are no API role''s');
select is((select count(*)::int from pg_proc p where p.proname in ('link_application_sign', 'link_fee_agreement_sign')), 2,
  'one link_application_sign and one link_fee_agreement_sign (the old ones dropped)');
select is((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p
           where p.proname in ('link_identity_state', 'link_identity_try', 'link_code_message_begin', 'link_code_message_finish', 'link_application_sign',
                               'link_fee_agreement_sign', 'signing_copy_unsent', 'signing_copy_retry', 'signing_copies_add')
             and not (p.prosecdef and p.proconfig = array['search_path=""'])),
  null, 'each is a definer with an empty search_path');
select is((select count(*)::int from information_schema.role_table_grants where table_schema = 'private' and table_name = 'link_identities'
           and grantee in ('anon', 'authenticated', 'service_role')), 0, 'no API role reads the portal''s checks');

-- ---------------------------------------------------------------- item 1: the portal never signs without the code

set local role service_role;
select throws_ok($$select public.link_application_sign((select f from fx), pg_temp.h('own-Dee'), null, pg_temp.h('answers v1'), 2)$$,
  '22023', 'identity not checked', 'no browser session: the portal signs nothing');
select throws_ok($$select pg_temp.sign(null, 'answers v1')$$, '22023', 'identity not checked', 'a browser that never passed signs nothing');
select is(pg_temp.state('own-Dee') - 'email', '{"passed": false, "locked": false, "code_live": false, "demo": false, "salt": null, "tries_left": 5}'::jsonb,
  'the link starts unchecked, with 5 tries');
select is(pg_temp.state('own-Dee') ->> 'email', 'dee@example.test', '... and says the contact''s address (the page masks it)');
reset role;
select is((select count(*)::int from private.link_identities), 0, 'reading the state writes nothing');
set local role service_role;
select is(pg_temp.try('own-Dee', '123456'), 'no_code', 'with no code emailed, a typed one is not counted');
create temp table c1 as select pg_temp.code('own-Dee', '123456') as out;
grant select on c1 to authenticated, service_role;
select is((select (out ->> 'go') || ':' || (out ->> 'to') from c1), 'true:dee@example.test', 'the code goes to the link''s contact');
select is(pg_temp.code('own-Dee', '654321'), '{"go": false, "reason": "TOO_SOON"}'::jsonb, '... one a minute');
select is((pg_temp.state('own-Dee') ->> 'code_live')::boolean, true, '... and is live');
select lives_ok($$select public.link_code_message_finish((select f from fx), ((select out from c1) ->> 'message_id')::bigint, 'prov-1', null)$$, 'the email went');
reset role;
select is((select status || ':' || kind || ':' || body from messages where id = ((select out from c1) ->> 'message_id')::bigint), 'sent:signing_code:Your code is [code]',
  '... recorded as a code email whose stored copy holds no code');
select is((select string_agg(action, ',' order by id) from audit_log where object_type = 'document_link'), 'link.code_sent', '... audited');
set local role service_role;
select is(pg_temp.try('own-Dee', '000000'), 'wrong', 'a wrong code is refused');
select is((pg_temp.state('own-Dee') ->> 'tries_left')::int, 4, '... and counted');
select is(pg_temp.try('own-Dee', '123456', 'browser-1'), 'passed', 'the right code passes');
select is((pg_temp.state('own-Dee') ->> 'passed')::boolean, true, '... for the browser that typed it');
select is((pg_temp.state('own-Dee', 'browser-2') ->> 'passed')::boolean, false, '... not for another');
select is((pg_temp.state('own-Dee-2') ->> 'passed')::boolean, false, '... nor on another token of the link');
select is(pg_temp.try('own-Dee', '123456', 'browser-3'), 'no_code', 'the code works once');
select throws_ok($$select pg_temp.sign(null, 'answers v1', 'browser-2')$$, '22023', 'identity not checked', 'another browser still signs nothing');

-- ---------------------------------------------------------------- item 1: the new-request branch records the check

select is(pg_temp.sign(null, 'answers v1') -> 'request_id', 'null'::jsonb, 'the browser that passed: hash first, the definer asks for the document');
create temp table d1 as select id from public.link_application_document_begin((select f from fx), pg_temp.h('own-Dee'), 1000, '\x01', 'v1');
grant select on d1 to authenticated, service_role;
create temp table s1 as select pg_temp.sign((select id from d1), 'answers v1') as out;
grant select on s1 to authenticated, service_role;
reset role;
select is((select string_agg(kind || coalesce(':' || (detail ->> 'check') || ':' || (detail ->> 'portal'), ''), ',' order by id) from signing_events
           where signer_id = ((select out from s1) ->> 'signer_id')::bigint),
  'portal,identity_passed:email_code:true', 'a new portal request records the code the browser passed, in the portal');
select is((select (detail ->> 'passed_at')::timestamptz = (select passed_at from private.link_identities) from signing_events
           where signer_id = ((select out from s1) ->> 'signer_id')::bigint and kind = 'identity_passed'), true, '... with when it passed');
set local role service_role;
select is((pg_temp.sign(null, 'answers v1') ->> 'reused')::boolean, true, 'a second press reuses the request');
reset role;
select is((select count(*)::int from signing_events where signer_id = ((select out from s1) ->> 'signer_id')::bigint), 2,
  '... and records nothing twice (one portal event, one pass)');

-- ---------------------------------------------------------------- item 1: the reuse branch (staff emailed the application first)

update signing_requests set status = 'voided' where id = ((select out from s1) ->> 'request_id')::bigint;
select pg_temp.as((select m from fx));
create temp table staff as select (public.funding_application_send((select f from fx), (select deal from fx), pg_temp.upload(), pg_temp.h('answers v2'), 2,
                                                                   now() + interval '30 days 1 minute') ->> 'request_id')::bigint as id;
grant select on staff to authenticated, service_role;
reset role;
set local role service_role;
create temp table s2 as select pg_temp.sign(null, 'answers v2') as out;
grant select on s2 to authenticated, service_role;
reset role;
select is((select (out ->> 'reused') || ':' || (out ->> 'request_id') from s2), 'true:' || (select id from staff), 'the portal reuses the request staff emailed');
select is((select string_agg(kind || coalesce(':' || (detail ->> 'portal'), ''), ',' order by id) from signing_events
           where signer_id = ((select out from s2) ->> 'signer_id')::bigint),
  'sent,portal,identity_passed:true', '... and records that it was signed in the portal, after the code');

-- ---------------------------------------------------------------- item 1: the lock, and a new token starts fresh

update private.link_identities set code_sent_at = now() - interval '2 minutes';
set local role service_role;
select is((pg_temp.code('own-Dee', '111111') ->> 'go')::boolean, true, 'a new code a minute later');
select pg_temp.try('own-Dee', '999999', 'browser-4') from generate_series(1, 3); -- the wrong code before the pass counts too
select is(pg_temp.try('own-Dee', '999999', 'browser-4'), 'locked', 'the 5th wrong code locks the code step');
select is(pg_temp.try('own-Dee', '111111', 'browser-4'), 'locked', '... so even the right code no longer passes');
select is(pg_temp.code('own-Dee', '222222'), '{"go": false, "reason": "LOCKED"}'::jsonb, '... and no code is emailed');
-- fix round 2 (N1): the lock and the tries are the link's, so another live token of it is locked too (es_2a_fix_2 clears it with a new token)
select is(pg_temp.state('own-Dee-2') - 'email', '{"passed": false, "locked": true, "code_live": false, "demo": false, "salt": null, "tries_left": 0}'::jsonb,
  'another live token of the link is locked too');
reset role;
select is((select string_agg(action, ',' order by id) filter (where action like 'link.identity%') from audit_log where object_type = 'document_link'),
  'link.identity_failed,link.identity_passed,link.identity_failed,link.identity_failed,link.identity_failed,link.identity_failed,link.identity_locked',
  'each try is audited, and so is the lock');

-- ---------------------------------------------------------------- item 2: no copy recipients on a funding document

select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_copies_add((select f from fx), (select id from staff), '[{"email": "cc@example.com"}]')$$, '22023',
  'a funding document has no copy recipients', 'a funding document is never copied to anyone');
reset role;

-- ---------------------------------------------------------------- item 7: a copy that failed, or never started, goes again

insert into signing_requests (client_id, contact_id, title, source, original_document_id, original_sha256, page_count, sent_by, status, signed_document_id, signed_sha256, signed_at)
  select a, ann, 'Order form', 'text', ca, sha256('orig'::bytea), 1, m, 'signed', ca, sha256('signed'::bytea), now() from fx;
insert into signing_signers (client_id, request_id, position, contact_id, name, email, status, signed_name, method, signed_at)
  select a, (select id from signing_requests where title = 'Order form'), 1, ann, 'Ann Test', 'ann@example.test', 'signed', 'Ann Test', 'typed', now() from fx;
insert into signing_copies (client_id, request_id, position, email) select a, (select id from signing_requests where title = 'Order form'), v.p, v.e from fx, (values (1, 'cc1@example.com'), (2, 'cc2@example.com')) v (p, e);
create temp table q as select (select id from signing_requests where title = 'Order form') as id,
  (select id from signing_copies where position = 1) as c1, (select id from signing_copies where position = 2) as c2;
grant select on q to authenticated, service_role;
set local role service_role;
select public.signing_copy_message_begin((select a from fx), (select c1 from q), sha256('cc1'::bytea), 'Signed', 'Body');
select public.signing_copy_message_finish((select a from fx), (select c1 from q), null, 'SEND_FAILED', false);
select lives_ok($$select public.signing_copy_unsent((select a from fx), (select c2 from q), 'NO_EMAIL_SENDER')$$, 'no email sender is recorded');
select throws_ok($$select public.signing_copy_unsent((select a from fx), (select c2 from q), 'not a code')$$, '22023', null, '... as a plain code');
select throws_ok($$select public.signing_copy_message_begin((select a from fx), (select c1 from q), sha256('cc1b'::bytea), 'Signed', 'Body')$$, 'SG005', null,
  'a failed copy does not go again on its own');
reset role;
select is((select string_agg((detail ->> 'copy') || ':' || (detail ->> 'code'), ',' order by id) from signing_events where kind = 'copy_not_sent'),
  '1:SEND_FAILED,2:NO_EMAIL_SENDER', 'each copy that did not go is on the request''s history, with why');
select pg_temp.as((select m from fx));
select is(public.signing_copy_retry((select a from fx), (select id from q)), 2, 'Send the copy again frees the failed copy (the other never started)');
reset role;
set local role service_role;
select is((select m ->> 'go' from public.signing_copy_message_begin((select a from fx), (select c1 from q), sha256('cc1b'::bytea), 'Signed', 'Body') m), 'true',
  '... so it goes again');
reset role;
select is((select count(*)::int from messages where kind = 'signing_copy' and status = 'failed'), 1, '... and the failed email stays on record');
select pg_temp.as((select m from fx));
select is(public.signing_copy_retry((select a from fx), (select id from q)), 1, 'a copy being sent is left alone');
reset role;
update signing_requests set status = 'sent', signed_at = null, signed_document_id = null, signed_sha256 = null where id = (select id from q);
select pg_temp.as((select m from fx));
select throws_ok($$select public.signing_copy_retry((select a from fx), (select id from q))$$, 'SG005', null, 'only a signed request''s copies go');
reset role;

select * from finish();
rollback;
