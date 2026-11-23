begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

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

-- Task F1-2f fix round 1 (EN725, review M3; funding spec §12, §18.5): the text kept at sign is the application in words, so it keeps the
-- signed PDFs' clock: when the vault's disposal disposes of the request's original or its signed copy (2 years after the deal closes),
-- the kept text goes with it. Fixtures (superuser; rolled back at the end): agency 1; client F (funding) with three contacts, each with an
-- open deal and a portal link asking the application (own hash 'own-<file>'); each signs with its text kept; Kim's signed copy is a
-- document of its own.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, 'F', 'America/New_York', 'funding', now() - interval '400 days' from agencies a;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, 'new_application', 'New Application', 1, 'open' from pipelines p;
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, 'Test', lower(v.f) || '@example.test' from clients c, (values ('Dee'), ('Ann'), ('Kim')) v (f);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select k.client_id, p.id, s.id, k.id, k.first_name || '-file' from contacts k
  join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days', now(), 'online_application'
  from opportunities o;
insert into document_requests (client_id, link_id, kind, position, title)
  select l.client_id, l.id, 'application', 1, 'Review and sign your application' from document_links l;

create temp table fx as select (select id from clients where name = 'F') as f;
grant select on fx to service_role;
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
-- ES-2a fix round 1 (item 1): the portal signs only for a browser that passed the emailed code on that link token; this marks the token's
-- link passed for the browser 'browser' and gives that browser's session hash
create function pg_temp.passed(p_client bigint, p_token bytea) returns bytea language sql security definer as $$
  insert into private.link_identities (link_id, client_id, link_hash, session_hash, session_expires_at, passed_at)
  select l.id, l.client_id, p_token, sha256('browser'::bytea), now() + interval '1 hour', now() from private.document_link_by_token(p_client, p_token) l where l.id is not null
  on conflict (link_id) do update set link_hash = excluded.link_hash, session_hash = excluded.session_hash, session_expires_at = excluded.session_expires_at,
    passed_at = excluded.passed_at;
  select sha256('browser'::bytea)
$$;
grant execute on function pg_temp.passed(bigint, bytea) to authenticated, service_role;
create function pg_temp.request(p_file text) returns bigint language sql as $$
  select (public.link_application_sign((select f from fx), pg_temp.h('own-' || p_file),
            (select id from public.link_application_document_begin((select f from fx), pg_temp.h('own-' || p_file), 1000, '\x01', 'v1')),
            sha256(convert_to(p_file, 'UTF8')), 2, null, pg_temp.passed((select f from fx), pg_temp.h('own-' || p_file))) ->> 'request_id')::bigint
$$;
grant execute on all functions in schema pg_temp to service_role;

set local role service_role;
create temp table rq as select pg_temp.request('Dee-file') as dee, pg_temp.request('Ann-file') as ann, pg_temp.request('Kim-file') as kim;
select public.link_application_text((select f from fx), pg_temp.h('own-' || v.file), v.id, array['Business funding application', v.file],
                                     pg_temp.passed((select f from fx), pg_temp.h('own-' || v.file))) -- ES-2a fix round 3 (P1): with the pass
from rq, lateral (values ('Dee-file', rq.dee), ('Ann-file', rq.ann), ('Kim-file', rq.kim)) v (file, id);
reset role;
-- Kim's signed copy, a stored contract of its own (as signing_document_begin and signing_complete leave it)
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select r.client_id, r.contact_id, r.opportunity_id, 'contract', 'contract-91.pdf', 'application/pdf', 2000, 'stored', 'signing', r.client_id || '/' || gen_random_uuid()
  from signing_requests r where r.id = (select kim from rq);
-- the three signed (superuser, as signing_complete leaves them): Dee's and Ann's signed copy is their original, Kim's its own document
update signing_signers set status = 'signed', signed_name = 'Test', method = 'typed', signed_at = now() - interval '3 years' where request_id in (select dee from rq union select ann from rq union select kim from rq);
update signing_requests r set status = 'signed', signed_at = now() - interval '3 years', signed_sha256 = sha256('s'::bytea),
  signed_document_id = case when r.id = (select kim from rq) then (select max(d.id) from vault_documents d where d.file_name = 'contract-91.pdf') else r.original_document_id end
where r.id in (select dee from rq union select ann from rq union select kim from rq);
-- past their date: Dee's original, Kim's signed copy; Ann's are not due
update vault_documents set retain_until = current_date - 1
where id in ((select original_document_id from signing_requests where id = (select dee from rq)), (select signed_document_id from signing_requests where id = (select kim from rq)));

select is((select count(*)::int from private.funding_application_texts), 3, 'three texts kept, one per signed application');
select is((select string_agg(p.oid::regprocedure::text || ':' || r, ', ') from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and p.proname = 'funding_application_text_disposed'
             and (has_function_privilege(r, p.oid, 'execute') or not (p.prosecdef and p.proconfig = array['search_path=""']))),
  null, 'the disposal trigger is a definer with an empty search_path, and no API role''s');

-- ---------------------------------------------------------------- the vault's disposal takes the text with the application's copies

set local role service_role;
select lives_ok($$select public.vault_mark_disposed((select f from fx), 'document', (select original_document_id from signing_requests where id = (select dee from rq)))$$,
  'the daily disposal disposes of Dee''s application (its original, also its signed copy here)');
select lives_ok($$select public.vault_mark_disposed((select f from fx), 'document', (select signed_document_id from signing_requests where id = (select kim from rq)))$$,
  'and of Kim''s signed copy');
reset role;
select is((select count(*)::int from private.funding_application_texts where request_id = (select dee from rq)), 0, '(M3) Dee''s kept text goes with her application''s copies');
select is((select count(*)::int from private.funding_application_texts where request_id = (select kim from rq)), 0, '... and Kim''s with her signed copy');
select is((select array_agg(request_id) from private.funding_application_texts), (select array[ann] from rq), 'Ann''s, not due, stays');
-- a document of another kind disposed of touches no text
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, 'bank_statement', 'bank-statement-91.pdf', 'application/pdf', 1000, 'stored', 'staff', f || '/' || gen_random_uuid() from fx;
update vault_documents set retain_until = current_date - 1 where file_name = 'bank-statement-91.pdf';
set local role service_role;
select public.vault_mark_disposed((select f from fx), 'document', (select id from vault_documents where file_name = 'bank-statement-91.pdf'));
reset role;
select is((select count(*)::int from private.funding_application_texts), 1, 'disposing of another document keeps the texts');

select * from finish();
rollback;
