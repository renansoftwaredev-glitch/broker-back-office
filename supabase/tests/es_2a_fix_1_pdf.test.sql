begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (see signing_expire_batch).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- ES-2a fix round 1 (EN995): item 4, the Verify lookup says whether the copy is sealed (set when the signed copy is stored, never for a
-- copy signed before the seal shipped); item 12, the certificate's chain head and event count over all of a request's events.
-- Fixtures (superuser; rolled back at the end): client A with request "old" (inserted signed, as a copy signed before the seal) and
-- request "new" (sent, then signed by storing its copy), each with one signer.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'contract', 'contract-' || n || '.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients, generate_series(1, 2) n;
insert into signing_requests (client_id, title, source, original_document_id, original_sha256, page_count, status, signed_document_id, signed_sha256, signed_at)
  select c.id, 'old', 'upload', d.id, sha256('x'::bytea), 1, 'signed', d.id, sha256('old'::bytea), now()
  from clients c join vault_documents d on d.client_id = c.id and d.file_name = 'contract-1.pdf';
insert into signing_requests (client_id, title, source, original_document_id, original_sha256, page_count, status)
  select c.id, 'new', 'upload', d.id, sha256('x'::bytea), 1, 'sent'
  from clients c join vault_documents d on d.client_id = c.id and d.file_name = 'contract-2.pdf';
insert into signing_signers (client_id, request_id, position, email, status, signed_name, method, signed_at)
  select r.client_id, r.id, 1, r.title || '@example.com', 'signed', 'Signer', 'typed', now() from signing_requests r;

-- ---------------------------------------------------------------- item 4: sealed

select is((select sealed from signing_requests where title = 'old'), false, 'a copy signed before the seal shipped is not sealed');
select is(public.signing_verify(sha256('old'::bytea)) -> 'sealed', 'false'::jsonb, '... and the Verify lookup says so');
update signing_requests set status = 'signed', signed_document_id = original_document_id, signed_sha256 = sha256('new'::bytea), signed_at = now()
  where title = 'new';
select is((select sealed from signing_requests where title = 'new'), true, 'a copy stored from now on is sealed');
select is(public.signing_verify(sha256('new'::bytea)),
          jsonb_build_object('title', 'new', 'status', 'signed', 'signers', 1, 'sealed', true),
          'the Verify lookup answers title, status, signer count and sealed, nothing else');
update signing_requests set title = 'old again' where title = 'old';
select is((select sealed from signing_requests where title = 'old again'), false, 'another change to an old copy''s request does not make it sealed');
select ok(not has_function_privilege('authenticated', 'private.signing_requests_sealed()', 'execute'), 'a member cannot run the trigger function');

-- ---------------------------------------------------------------- item 12: the audit head

select ok(not has_function_privilege('anon', 'public.signing_audit_head(bigint, bigint)', 'execute'), 'anon cannot read the audit head');
select ok(not has_function_privilege('authenticated', 'public.signing_audit_head(bigint, bigint)', 'execute'), 'a member cannot read it');
select ok(has_function_privilege('service_role', 'public.signing_audit_head(bigint, bigint)', 'execute'), 'the server (service role) reads it');
select is(public.signing_audit_head((select id from clients), (select id from signing_requests where title = 'new')), null, 'no events, no head');

-- 2,500 events on one request: more than the 2,000 the app once read
select private.signing_event(s.client_id, s.id, 'viewed', '203.0.113.9', 'Test', s.email)
  from signing_signers s join signing_requests r on r.id = s.request_id, generate_series(1, 2500)
  where r.title = 'new';
select is(public.signing_audit_head((select id from clients), (select id from signing_requests where title = 'new')),
          (select jsonb_build_object('sha256', encode(e.sha256, 'hex'), 'events', 2500) from signing_events e
           join signing_requests r on r.id = e.request_id where r.title = 'new' and e.chain_seq = 2500),
          'the head is the newest event''s SHA-256 and the count covers every event');
select is(public.signing_audit_head((select id from clients) + 1000, (select id from signing_requests where title = 'new')), null,
          'another client''s id reads nothing');

select * from finish();
rollback;
