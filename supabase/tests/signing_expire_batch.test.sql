begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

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

-- The signing expiry job's batch (engine Task 72 fix round 2, EN190): the ids are claimed once in a CTE (order, limit, skip locked) and
-- then updated, so a run never expires more than its batch. Fixtures (superuser; rolled back at the end): one client (back-dated, EF10)
-- with three requests whose signers' links ran out a minute ago.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into contacts (client_id, first_name, email) select id, 'Ann', 'ann@example.com' from clients;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'contract', 'contract-1.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients;
insert into signing_requests (client_id, contact_id, title, source, original_document_id, original_sha256, page_count)
  select k.client_id, k.id, 'Agreement ' || n, 'upload', d.id, sha256('x'::bytea), 1
  from contacts k join vault_documents d on d.client_id = k.client_id, generate_series(1, 3) n;
insert into signing_signers (client_id, request_id, email, token_hash, expires_at)
  select client_id, id, 'ann@example.com', sha256(convert_to('expire-' || id, 'UTF8')), now() - interval '1 minute' from signing_requests;

select is(private.signing_expire(1), 1, 'a run with a batch of 1 expires exactly 1 of 3 due signers');
select is(private.signing_expire(1), 1, '... and the next run 1 more');
select is((select count(*) from signing_signers where status = 'expired'), 2::bigint, 'two expired after two runs');
select is(private.signing_expire(1), 1, 'the third run takes the last one');
select is(private.signing_expire(1), 0, 'and then there is nothing left to expire');

select * from finish();
rollback;
