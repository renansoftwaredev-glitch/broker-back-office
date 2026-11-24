begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (see signing_expire_batch).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
delete from private.signing_seal_keys; -- the install's seal key: the file's own, rolled back at the end

-- Task ES-2a: the seal key (stored sealed, reached only by the service role), the Verify lookup and the signing events' hash chain.
-- Fixtures (superuser; rolled back at the end): one client with two signed requests, a second client deleted.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, created_at) select id, c, now() - interval '1 day' from agencies, unnest(array['A', 'B']) c;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'contract', 'contract-' || n || '.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients, generate_series(1, 2) n;
insert into signing_requests (client_id, title, source, original_document_id, original_sha256, page_count, status, signed_document_id, signed_sha256, signed_at)
  select c.id, c.name || ' agreement ' || n, 'upload', d.id, sha256('x'::bytea), 1, 'signed', d.id, sha256(convert_to(c.name || n, 'UTF8')), now()
  from clients c cross join lateral (select v.id, row_number() over (order by v.id) n from vault_documents v where v.client_id = c.id) d;
insert into signing_signers (client_id, request_id, position, email, status, signed_name, method, signed_at)
  select r.client_id, r.id, p, 'p' || p || '@example.com', 'signed', 'Signer', 'typed', now() from signing_requests r, generate_series(1, 2) p;

-- ---------------------------------------------------------------- the seal key

select is((select count(*) from information_schema.role_table_grants where table_schema = 'private' and table_name = 'signing_seal_keys'
           and grantee in ('anon', 'authenticated', 'service_role')), 0::bigint, 'no API role has any grant on the seal keys table');
select ok(not has_function_privilege('anon', 'public.signing_seal_key()', 'execute'), 'anon cannot read the seal key');
select ok(not has_function_privilege('authenticated', 'public.signing_seal_key()', 'execute'), 'a member cannot read the seal key');
select ok(not has_function_privilege('authenticated', 'public.signing_seal_key_put(text, bytea, bytea, text)', 'execute'), 'a member cannot store one');
select ok(has_function_privilege('service_role', 'public.signing_seal_key()', 'execute'), 'the server (service role) reads it');
select is((select count(*) from public.signing_seal_key()), 0::bigint, 'no key until the first seal');
select throws_ok($$select public.signing_seal_key_put('short', 'k'::bytea, 'w'::bytea, 'v1')$$, '23514', null, 'a key that is not one is refused');
select is((select certificate_pem from public.signing_seal_key_put(repeat('C', 200), repeat('k', 200)::bytea, repeat('w', 60)::bytea, 'v1')), repeat('C', 200),
          'the first key stored is handed back');
select is((select certificate_pem from public.signing_seal_key_put(repeat('D', 200), repeat('k', 200)::bytea, repeat('w', 60)::bytea, 'v1')), repeat('C', 200),
          'a second server storing its own at the same time gets the first one back');
select is((select count(*) from private.signing_seal_keys), 1::bigint, '... and only one is kept');

-- ---------------------------------------------------------------- the Verify lookup

select ok(not has_function_privilege('anon', 'public.signing_verify(bytea)', 'execute'), 'anon calls the lookup only through the Verify route');
select is(public.signing_verify(sha256(convert_to('A1', 'UTF8'))), jsonb_build_object('title', 'A agreement 1', 'status', 'signed', 'signers', 2, 'sealed', false),
          'a signed copy''s SHA-256 answers its title, status and how many signed and whether it is sealed (ES-2a fix round 1: inserted signed, so not), nothing else');
select is(public.signing_verify(sha256(convert_to('nope', 'UTF8'))), null, 'any other hash matches nothing');
select is(public.signing_verify('\x00'::bytea), null, 'a value that is not a SHA-256 matches nothing');
update clients set deleted_at = now() where name = 'B';
select is(public.signing_verify(sha256(convert_to('B1', 'UTF8'))), null, 'a deleted client''s copies match nothing');

-- ---------------------------------------------------------------- the events' hash chain

select private.signing_event(s.client_id, s.id, 'sent', null, null, s.email) from signing_signers s order by s.id;
select private.signing_event(s.client_id, s.id, 'viewed', '203.0.113.9', 'Test', s.email) from signing_signers s where s.position = 1 order by s.id;
select is((select array_agg(e.chain_seq order by e.id) from signing_events e join signing_requests r on r.id = e.request_id where r.title = 'A agreement 1'),
          array[1, 2, 3], 'each request''s events are numbered 1, 2, 3 in the order recorded');
select is((select count(*) from signing_events where chain_seq = 1), (select count(*) from signing_requests), 'each request''s chain starts at 1');
select is((select count(*) from signing_events e where e.chain_seq > 1 and e.prev_sha256 is distinct from
             (select p.sha256 from signing_events p where p.request_id = e.request_id and p.chain_seq = e.chain_seq - 1)), 0::bigint,
          'every event stores the hash of the one before it');
select is((select count(*) from signing_events e where e.sha256 <> private.signing_event_hash(e.prev_sha256, e)), 0::bigint,
          'every event''s hash covers its own fields and the one before it');
update signing_events set ip = '198.51.100.1' where chain_seq = 2 and request_id = (select id from signing_requests where title = 'A agreement 1');
select is((select count(*) from signing_events e where e.sha256 <> private.signing_event_hash(e.prev_sha256, e)), 1::bigint,
          'a changed event no longer matches its hash');
select is((select request_id from signing_events order by id limit 1), (select s.request_id from signing_signers s join signing_events e on e.signer_id = s.id order by e.id limit 1),
          'the trigger files each event under its signer''s request');

-- ES-2a fix round 4 (EN1001): the chain's two functions are no API role's, and an event a definer records for the server still chains
select is((select string_agg(p.oid::regprocedure::text || ':' || r, ', ') from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
             and p.proname in ('signing_event_hash', 'signing_events_chain')),
  null, 'the chain''s hash and trigger functions are no API role''s');
select set_config('test.signer', (select s.client_id || ',' || s.id from signing_signers s join signing_requests r on r.id = s.request_id
                                  where r.title = 'A agreement 1' and s.position = 1), true);
set local role service_role;
select public.signing_event_note(split_part(current_setting('test.signer'), ',', 1)::bigint, split_part(current_setting('test.signer'), ',', 2)::bigint,
                                 null, 'opened', null, null, 'document', gen_random_uuid());
reset role;
select is((select array_agg(e.chain_seq order by e.id) from signing_events e join signing_requests r on r.id = e.request_id where r.title = 'A agreement 1'),
          array[1, 2, 3, 4], 'the service role''s event (signing_event_note) continues the request''s chain');
select is((select count(*) from signing_events e where e.sha256 <> private.signing_event_hash(e.prev_sha256, e)), 1::bigint,
          '... and its hash covers its own fields and the one before it');

select * from finish();
rollback;
