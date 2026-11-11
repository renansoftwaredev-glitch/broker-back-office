begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(12);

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

-- Task 88 fix round 1 (review I3, Minor 5): every file rendered from written content is listed in signing_written_files (so the saved
-- contracts list can leave it out); a sensitive number split across runs of one line (part bold, part plain) is still refused (CR020).
-- Task 88 (EN176): a document written in the app. Its structured content (and its logo) is kept beside the template, written only through
-- signing_template_save by owners and admins, never audited (a document's contents stay out of the audit log), refused when it holds a
-- sensitive number (CR020). The template's version goes up when its document changes.
-- M = owner, S = staff assigned to A. A (back-dated one day) has two stored contract PDFs cA and cB; B is another client with cC.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com'),
  ('44444444-4444-4444-4444-444444444444', 'sam@example.com');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at, timezone) select id, v.n, now() - interval '1 day', 'America/Chicago' from agencies cross join (values ('A'), ('B')) v (n);
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', v.f, 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid()
  from clients c join (values ('A', 'contract-1.pdf'), ('A', 'contract-2.pdf'), ('B', 'contract-3.pdf')) v (n, f) on v.n = c.name;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from vault_documents where file_name = 'contract-1.pdf') as ca, (select id from vault_documents where file_name = 'contract-2.pdf') as cb,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '[{"position": 1, "role": "Client", "signer": "contact"}]'::jsonb as roles,
       '[{"signer_position": 1, "kind": "signature", "page": 1, "x": 0.1, "y": 0.5, "w": 0.3, "h": 0.05, "required": true}]'::jsonb as fields,
       '{"blocks": [{"type": "paragraph", "lines": [[{"text": "Hello "}, {"merge": "contact.first_name"}]]}]}'::jsonb as content,
       '\x89504e470d0a1a0a0000'::bytea as logo;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- save(id, doc, sha, content, logo): the editor's save as the caller (null id: a new template)
create function pg_temp.save(p_id bigint, p_doc bigint, p_sha text, p_content jsonb, p_logo bytea default null) returns bigint language sql as $$
  select public.signing_template_save((select a from fx), p_id, 'Written', 'Written agreement', p_doc, sha256(convert_to(p_sha, 'UTF8')), 1,
                                      (select roles from fx), 30, 3, (select fields from fx), true, p_content, p_logo);
$$;
grant execute on function pg_temp.save(bigint, bigint, text, jsonb, bytea) to authenticated, service_role;


select is((select count(*) from pg_proc where proname = 'signing_template_save' and pronamespace = 'public'::regnamespace), 1::bigint, 'still only one signing_template_save');
select is((select relrowsecurity from pg_class where oid = 'public.signing_written_files'::regclass), true, 'the written files table has row-level security');
select is((select array_agg(has_table_privilege('anon', 'public.signing_written_files', p) order by p) from unnest(array['select', 'insert', 'update', 'delete']) p),
  array[false, false, false, false], 'anon reaches no written file');

select pg_temp.as((select m from fx));
create temp table t1 as select pg_temp.save(null, (select ca from fx), 'one', (select content from fx)) as id;
grant select on t1 to authenticated, service_role;
select is((select array_agg(document_id) from signing_written_files), array[(select ca from fx)], 'a written save lists its file');
select lives_ok($$select pg_temp.save((select id from t1), (select cb from fx), 'two', (select content from fx))$$, 'a new version');
select is((select array_agg(document_id order by document_id) from signing_written_files), (select array_agg(x order by x) from unnest(array[(select ca from fx), (select cb from fx)]) x), 'every version''s file stays listed');
create temp table t2 as select pg_temp.save(null, (select cb from fx), 'three', null) as id;
select is((select count(*) from signing_written_files), 2::bigint, 'an uploaded PDF is not listed');

-- a sensitive number split across runs of one line
select throws_ok($$select pg_temp.save((select id from t1), (select ca from fx), 'four',
  '{"blocks": [{"type": "paragraph", "lines": [[{"text": "SSN 123-45-", "bold": true}, {"text": "6789"}]]}]}'::jsonb)$$,
  'CR020', null, 'a sensitive number split between bold and plain text is refused');
select lives_ok($$select pg_temp.save((select id from t1), (select ca from fx), 'five',
  '{"blocks": [{"type": "paragraph", "lines": [[{"text": "Call 555-"}, {"text": "0100", "bold": true}], [{"text": "Unit 12"}]]}]}'::jsonb)$$,
  'ordinary numbers across runs are kept');

select pg_temp.as((select s from fx));
select is((select count(*) from signing_written_files), 2::bigint, 'staff see which files are written ones (they send from the same lists)');
select throws_ok($$insert into signing_written_files (client_id, document_id) values ((select a from fx), (select cb from fx))$$, '42501', null, 'staff cannot list a file');
reset role;
select pg_temp.as((select m from fx));
select throws_ok($$insert into signing_written_files (client_id, document_id) values ((select a from fx), (select id from vault_documents where file_name = 'contract-3.pdf'))$$, '23503', null,
  'a written file stays with its own client');

select * from finish();
rollback;
