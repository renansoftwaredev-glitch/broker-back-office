begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(24);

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

-- ---------------------------------------------------------------- the function and the table

select is((select count(*) from pg_proc where proname = 'signing_template_save' and pronamespace = 'public'::regnamespace), 1::bigint, 'only one signing_template_save exists');
-- Task ES-2b (item 2): then the revision the save started from (20261123170100)
select is(pg_get_function_identity_arguments('public.signing_template_save'::regproc) like '%p_fields jsonb, p_not_excluded boolean, p_content jsonb, p_logo bytea, p_revision integer', true,
  'it takes the written content and the logo, then the revision, last');
select is(
  (select array_agg(has_function_privilege(rl, 'public.signing_template_save(bigint, bigint, text, text, bigint, bytea, integer, jsonb, integer, integer, jsonb, boolean, jsonb, bytea, integer)', 'execute') order by rl)
   from unnest(array['anon', 'authenticated']) rl),
  array[false, true], 'members save templates through it; anon cannot');
select is((select relrowsecurity from pg_class where oid = 'public.signing_template_contents'::regclass), true, 'the contents table has row-level security');
select is((select array_agg(has_table_privilege('anon', 'public.signing_template_contents', p) order by p) from unnest(array['select', 'insert', 'update', 'delete']) p),
  array[false, false, false, false], 'anon reaches no content');
select is((select count(*) from pg_trigger where tgrelid = 'public.signing_template_contents'::regclass and tgname like 'audit%'), 0::bigint,
  'a document''s contents are never copied into the audit log');

-- ---------------------------------------------------------------- saving written content

select pg_temp.as((select m from fx));
create temp table t1 as select pg_temp.save(null, (select ca from fx), 'one', (select content from fx), (select logo from fx)) as id;
grant select on t1 to authenticated, service_role;
select is((select content from signing_template_contents where template_id = (select id from t1)), (select content from fx), 'the content is kept with the template');
select is((select logo from signing_template_contents where template_id = (select id from t1)), (select logo from fx), 'and the logo');
select is((select version from signing_templates where id = (select id from t1)), 1, 'a new template is version 1');

-- the same document again (signers or days changed): same version
select lives_ok($$select pg_temp.save((select id from t1), (select ca from fx), 'one', (select content from fx), (select logo from fx))$$, 'saving again with the same document');
select is((select version from signing_templates where id = (select id from t1)), 1, 'keeps the version when the document is the same');
-- a new rendered document: the next version; no logo now
select lives_ok($$select pg_temp.save((select id from t1), (select cb from fx), 'two', '{"blocks": [{"type": "page_break"}]}'::jsonb)$$, 'saving a changed document');
select is((select version from signing_templates where id = (select id from t1)), 2, 'a changed document is the next version');
select is((select logo from signing_template_contents where template_id = (select id from t1)), null, 'the logo removed');
-- the same template switched to an uploaded PDF: no written content any more
select lives_ok($$select pg_temp.save((select id from t1), (select ca from fx), 'three', null)$$, 'saving with an uploaded PDF');
select is((select count(*) from signing_template_contents where template_id = (select id from t1)), 0::bigint, 'drops the written content');
select is((select version from signing_templates where id = (select id from t1)), 3, 'and is the next version');

-- ---------------------------------------------------------------- refusals

select throws_ok($$select pg_temp.save((select id from t1), (select ca from fx), 'four', '{"blocks": [{"type": "paragraph", "lines": [[{"text": "SSN 123-45-6789"}]]}]}'::jsonb)$$,
  'CR020', null, 'a sensitive number in the text is refused');
select throws_ok($$select pg_temp.save((select id from t1), (select ca from fx), 'four', (select content from fx), '\x00010203'::bytea)$$,
  '23514', null, 'a logo that is not a PNG is refused');
select throws_ok($$select pg_temp.save((select id from t1), (select ca from fx), 'four', '[1, 2]'::jsonb)$$, '23514', null, 'content that is not an object is refused');
select throws_ok($$select pg_temp.save((select id from t1), (select ca from fx), 'four', jsonb_build_object('blocks', repeat('x', 1048577)))$$, '23514', null,
  'content over 1 MB is refused [A]');

select pg_temp.as((select s from fx));
select throws_ok($$select pg_temp.save(null, (select ca from fx), 'five', (select content from fx))$$, '42501', null, 'staff cannot save a written template');
select is((select count(*) from signing_template_contents), 0::bigint, 'staff do not read the written content (they only send templates)');
reset role;
select pg_temp.as((select m from fx));
select throws_ok(
  $$insert into signing_template_contents (client_id, template_id, content) values ((select b from fx), (select id from t1), (select content from fx))$$,
  '23503', null, 'content stays with its own client''s template');

select * from finish();
rollback;
