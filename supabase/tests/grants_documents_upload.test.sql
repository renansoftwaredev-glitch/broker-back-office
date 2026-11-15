begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(75);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 11 (spec §4.3.1, §9.3, §11; rulings T11-a, T11-c, T11-e, T11-f): the grant upload's own begin, the vault's
-- begin refusing grant evidence, the job queued when the file arrives, vault_open refusing a file that failed its malware check, the scan
-- status the open dialog warns with, an abandoned upload left to the vault's disposal after a day, and Try again. Fixtures (superuser;
-- rolled back): agency 1 with O owner, S1 staff (no vault grant) and S2 staff, both assigned to client F (funding pack, an own account so
-- the grant desk is on); companies X and Y of F with contacts cX and cY; workspaces Wx (S1, primary contact cX) and Wy (S2). Agency 2:
-- O2 owner. A loan document Dl of cX (stored, with its secret row), not linked.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies where name = 'agency-1';
insert into client_plans (client_id, internal) select id, true from clients where name = 'F';
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u)
  where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('X'), ('Y')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || name from companies where name in ('X', 'Y');
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k.client_id, k.id, 'business_document', 'business-document-1.pdf', 'application/pdf', 10, 'stored', 'staff', k.client_id || '/' || gen_random_uuid()
  from contacts k where k.first_name = 'cX';
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  select client_id, id, '\x01aa', 'v1' from vault_documents where file_name = 'business-document-1.pdf';

create temp table fx as
select (select id from clients where name = 'F') as f, (select agency_id from clients where name = 'F') as agency,
       (select id from companies where name = 'X') as x, (select id from companies where name = 'Y') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy,
       (select id from vault_documents where file_name = 'business-document-1.pdf') as dl;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal, 'amr',
    jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
-- an upload begun by S1 into Wx, by name: its vault row id as <name>, its link id as g<name>
create function pg_temp.upload(p_name text, p_mime text default 'application/pdf', p_kind text default 'business_plan') returns void language sql as $$
  insert into ids select v.n, v.i from grant_document_begin(pg_temp.id('Wx'), p_kind, p_mime, 2048, '\x01dd', 'v1') b,
    lateral (values (p_name, b.id), ('g' || p_name, b.grant_document_id)) v (n, i);
$$;
grant execute on function pg_temp.upload(text, text, text) to authenticated;
create function pg_temp.jobs(p_link bigint) returns text language sql as $$
  select string_agg(status, ',' order by id) from public.grant_jobs where dedupe_key = 'extract_document:' || p_link
$$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;

-- ---------------------------------------------------------------- T11-a: the vault's own begin never makes grant evidence

select throws_ok($$select vault_document_begin(f, cx, null, 'grant_evidence', 'application/pdf', 10, '\x01', 'v1') from fx$$, '22023',
  'Grant evidence is uploaded from its grant workspace.', 'an owner cannot begin a grant_evidence row through the vault''s begin');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select vault_document_begin(f, null, null, 'grant_evidence', 'application/pdf', 10, '\x01', 'v1') from fx$$, '22023',
  'Grant evidence is uploaded from its grant workspace.', 'nor a staffer, with no contact');
select lives_ok($$select vault_document_begin(f, cx, null, 'business_document', 'application/pdf', 10, '\x01', 'v1') from fx$$,
  'every other class begins as before');
select throws_ok($$select vault_document_begin(f, cx, null, 'business_document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 10, '\x01', 'v1') from fx$$,
  '22023', 'unknown file type', 'the general vault takes no DOCX (ruling T11-b: the grant upload does)');

-- ---------------------------------------------------------------- T11-a: grant_document_begin

select lives_ok($$select pg_temp.upload('U1')$$, 'S1, staff with no vault grant, begins a grant upload into the workspace S1 works on');
select is((select concat_ws(' ', class, company_id = (select x from fx), contact_id = (select cx from fx), status, file_name, mime, size_bytes,
                            uploaded_by, source) from vault_documents where id = pg_temp.id('U1')),
  'grant_evidence t t pending grant-evidence-1.pdf application/pdf 2048 44444444-4444-4444-4444-444444444444 staff',
  'the row: grant evidence, the workspace''s company and primary contact, pending, named by the vault''s rule');
select is((select concat_ws(' ', workspace_id = pg_temp.id('Wx'), vault_document_id = pg_temp.id('U1'), kind, text_status, scan_status, linked_by,
                            retried_at is null) from grant_documents where id = pg_temp.id('gU1')),
  't t business_plan pending unscanned 44444444-4444-4444-4444-444444444444 t',
  'bound to the workspace in the same call: unscanned, never clean, waiting to be read');
reset role;
select is((select count(*) from private.vault_secrets where document_id = pg_temp.id('U1')), 1::bigint, 'its wrapped key is kept');
select is((select concat_ws(' ', user_id, action) from vault_access_log where item_kind = 'document' and item_id = pg_temp.id('U1')),
  '44444444-4444-4444-4444-444444444444 upload', 'the upload is in the vault log');
select is((select concat_ws(' ', action, object_type, after ->> 'workspace_id' = pg_temp.id('Wx')::text, after ->> 'kind')
           from audit_log where action = 'grant_document.upload' and object_id = pg_temp.id('gU1')::text),
  'grant_document.upload grant_document t business_plan', 'and audited');
select is(pg_temp.jobs(pg_temp.id('gU1')), null, 'nothing is read before the file arrives');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), pg_temp.id('U1'), 'other')$$, '23505', null, 'it is linked already');
select lives_ok($$select vault_document_complete(pg_temp.id('U1'))$$, 'the vault''s own finish marks it stored');
reset role;
select is(pg_temp.jobs(pg_temp.id('gU1')), 'queued', 'and its arrival queues the extraction, once');
update vault_documents set status = 'stored' where id = pg_temp.id('U1');
select is(pg_temp.jobs(pg_temp.id('gU1')), 'queued', 'another write of the row queues no other');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select pg_temp.upload('U2', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'financial_statement')$$,
  'a DOCX begins too (T11-b)');
select vault_document_complete(pg_temp.id('U2'));
select is((select file_name || ' ' || mime from vault_documents where id = pg_temp.id('U2')),
  'grant-evidence-2.docx application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'named .docx, the next number on the contact');
select throws_ok($$select pg_temp.upload('U3', 'image/png')$$, '22023', 'unknown file type', 'a grant upload is a PDF or a DOCX');
select throws_ok($$select pg_temp.upload('U3', 'application/vnd.ms-word.document.macroEnabled.12')$$, '22023', 'unknown file type',
  'never a macro-enabled Word file');
select throws_ok($$select grant_document_begin(pg_temp.id('Wx'), 'business_plan', 'application/pdf', 30000000, '\x01', 'v1')$$, '23514', null,
  'the vault''s 25 MiB cap holds');
select throws_ok($$select grant_document_begin(pg_temp.id('Wx'), 'scrapbook', 'application/pdf', 10, '\x01', 'v1')$$, '23514', null,
  'a kind not on the list');
select throws_ok($$select grant_document_begin(pg_temp.id('Wy'), 'business_plan', 'application/pdf', 10, '\x01', 'v1')$$, '42501',
  'workspace not found', 'S1 cannot upload into Y''s workspace');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_document_begin(pg_temp.id('Wx'), 'business_plan', 'application/pdf', 10, '\x01', 'v1')$$, '42501', null,
  'nor another agency');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444', 'aal1');
select throws_ok($$select grant_document_begin(pg_temp.id('Wx'), 'business_plan', 'application/pdf', 10, '\x01', 'v1')$$, '42501', null,
  'nor S1 without MFA');
reset role;
update client_plans set internal = false where client_id = (select f from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_begin(pg_temp.id('Wx'), 'business_plan', 'application/pdf', 10, '\x01', 'v1')$$, 'PL001', null,
  'the grant desk must be on the plan');
reset role;
update client_plans set internal = true where client_id = (select f from fx);
-- the primary contact moved to Y: the next upload names no contact, so it names no other company (R1)
update contacts set company_id = (select y from fx) where id = (select cx from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.upload('U4');
select is((select coalesce(contact_id::text, 'none') || ' ' || (company_id = (select x from fx)) || ' ' || file_name from vault_documents where id = pg_temp.id('U4')),
  'none true grant-evidence-1.pdf', 'a primary contact of another company is left out; the company is the workspace''s');
reset role;
update contacts set company_id = (select x from fx) where id = (select cx from fx);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_workspace_archive(pg_temp.id('Wy'));
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_document_begin(pg_temp.id('Wy'), 'business_plan', 'application/pdf', 10, '\x01', 'v1')$$, 'GR014',
  'This grant workspace is archived.', 'an archived workspace takes no upload (fix round 1)');
reset role;

-- ---------------------------------------------------------------- T11-c: a file that failed its malware check is never opened

update grant_documents set scan_status = 'infected' where id = pg_temp.id('gU1');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(vault_open('document', pg_temp.id('U1'), 'review', null), '{"ok": false, "code": "MALWARE"}'::jsonb,
  'an owner cannot open an infected grant document');
reset role;
select is((select concat_ws(' ', action, refusal) from vault_access_log where item_id = pg_temp.id('U1') order by id desc limit 1),
  'failed_attempt MALWARE', 'the refusal is logged');
update grant_documents set scan_status = 'scan_failed' where id = pg_temp.id('gU1');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(vault_open('document', pg_temp.id('U1'), 'review', null) ->> 'code', 'MALWARE', 'nor a staffer one whose check failed');
select is(grant_scan_status(pg_temp.id('U1')), 'scan_failed', 'the open dialog reads why');
reset role;
update grant_documents set scan_status = 'unscanned' where id = pg_temp.id('gU1');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(vault_open('document', pg_temp.id('U1'), 'review', null) ->> 'ok', 'true', 'an unscanned one opens (the dialog warns first)');
select is(grant_scan_status(pg_temp.id('U1')), 'unscanned', 'and the dialog reads unscanned for it');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(vault_open('document', (select dl from fx), 'review', null) ->> 'ok', 'true', 'a loan document with no link opens as before');
select is(grant_scan_status((select dl from fx)), null, 'with no warning');
-- the same loan document linked to X's workspace (unscanned): warned too
select lives_ok($$insert into ids select 'gDl', grant_document_link(pg_temp.id('Wx'), (select dl from fx), 'other')$$, 'the owner links it');
select is(grant_scan_status((select dl from fx)), 'unscanned', 'a linked loan document is warned like any grant document');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(grant_scan_status(pg_temp.id('U1')), null, 'another agency learns nothing');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(grant_scan_status(pg_temp.id('U1')), 'unscanned', 'staff of the client read it, as they read the vault''s list');
-- fix wave B (carry, Task 11): the vault's lists and packs read every row's status in one call
select is((select array_agg(document_id || ' ' || scan_status order by document_id) from grant_scan_statuses(array[pg_temp.id('U1'), (select dl from fx), -1])),
  (select array_agg(i || ' unscanned' order by i) from unnest(array[pg_temp.id('U1'), (select dl from fx)]) i), 'the lists read each linked document''s status, nothing for one that does not exist');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_scan_statuses(array[pg_temp.id('U1'), (select dl from fx)])), 0::bigint, 'another agency learns nothing from the lists');
reset role;
update grant_documents set scan_status = 'infected' where id = pg_temp.id('gDl');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select scan_status from grant_scan_statuses(array[(select dl from fx)])), 'infected', 'the worst status of a document''s links, as the dialog''s');
reset role;
update grant_documents set scan_status = 'unscanned' where id = pg_temp.id('gDl');

-- ---------------------------------------------------------------- T11-f: Try again

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'GR019', 'nothing to read again',
  'a document waiting to be read has nothing to try again');
reset role;
update grant_jobs set status = 'done', finished_at = now() where dedupe_key = 'extract_document:' || pg_temp.id('gU1');
update grant_documents set text_status = 'failed' where id = pg_temp.id('gU1');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'GR009',
  'This file has not been scanned for malware. Choose Read it anyway to continue.', 'under ask, an unscanned file needs Read it anyway first');
select lives_ok($$select grant_document_read_unscanned(pg_temp.id('gU1'))$$, 'S1 chooses Read it anyway');
reset role;
select is(pg_temp.jobs(pg_temp.id('gU1')), 'done', 'which queues nothing for a failed document');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'then Try again');
reset role;
select is((select text_status || ' ' || (retried_at > now() - interval '1 minute') from grant_documents where id = pg_temp.id('gU1')), 'pending true',
  'the document waits to be read again, with the time of the retry');
select is(pg_temp.jobs(pg_temp.id('gU1')), 'done,queued', 'and its job is queued again');
select is((select concat_ws(' ', before ->> 'text_status', after ->> 'text_status') from audit_log where action = 'grant_document.retry'),
  'failed pending', 'audited');
-- the click race: Read it anyway while the job was finishing left it waiting with the choice made; Try again queues it
update grant_jobs set status = 'done', finished_at = now() where dedupe_key = 'extract_document:' || pg_temp.id('gU1');
update grant_documents set text_status = 'awaiting_ack' where id = pg_temp.id('gU1');
update grant_jobs set status = 'running' where dedupe_key = 'extract_document:' || pg_temp.id('gU1') and id = (select max(id) from grant_jobs where dedupe_key = 'extract_document:' || pg_temp.id('gU1'));
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'GR020', 'being read', 'not while its job runs');
reset role;
update grant_jobs set status = 'done' where dedupe_key = 'extract_document:' || pg_temp.id('gU1');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, 'awaiting the choice, already made, with its job finished: Try again queues it');
reset role;
select is(pg_temp.jobs(pg_temp.id('gU1')), 'done,done,queued', '... once');
-- no choice made yet: under ask Try again asks for it; under allow it reads
update grant_jobs set status = 'done' where dedupe_key = 'extract_document:' || pg_temp.id('gU2');
update grant_documents set text_status = 'awaiting_ack' where id = pg_temp.id('gU2');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_retry(pg_temp.id('gU2'))$$, 'GR009', null, 'awaiting the choice under ask: Read it anyway first');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_settings_save((select agency from fx), 'block');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_retry(pg_temp.id('gU2'))$$, 'GR010', null, 'under block, never');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_settings_save((select agency from fx), 'allow');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_retry(pg_temp.id('gU2'))$$, 'under allow it reads with no choice');
reset role;
-- blocked by the rule, which has changed since: Try again reads it now; blocked as infected: never
update grant_jobs set status = 'done' where dedupe_key = 'extract_document:' || pg_temp.id('gU2');
update grant_documents set text_status = 'blocked' where id = pg_temp.id('gU2');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_retry(pg_temp.id('gU2'))$$, 'a file the old rule blocked is read under the new one');
reset role;
update grant_jobs set status = 'done' where dedupe_key = 'extract_document:' || pg_temp.id('gU2');
update grant_documents set text_status = 'blocked', scan_status = 'infected' where id = pg_temp.id('gU2');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_retry(pg_temp.id('gU2'))$$, 'GR019', 'nothing to read again', 'an infected file is never read');
select throws_ok($$select grant_document_retry(pg_temp.id('gU4'))$$, 'GR011', 'This upload has not finished.',
  'an upload whose file has not arrived has nothing to read: its own refusal, not "disposed" (fix round 1)');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_document_retry(pg_temp.id('gU1'))$$, '42501', null, 'S2 cannot retry in X''s workspace');
reset role;

-- ---------------------------------------------------------------- T11-e: an upload whose file never arrived

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.upload('Old');
select pg_temp.upload('Young');
reset role;
update vault_documents set created_at = now() - interval '25 hours' where id = pg_temp.id('Old');
update vault_documents set created_at = now() - interval '23 hours' where id = pg_temp.id('Young');
update vault_documents set created_at = now() - interval '30 days' where id = pg_temp.id('U2');
select is(private.grant_document_protected(pg_temp.id('Old')), false, 'a grant upload still pending after a day holds nothing to keep');
select is(private.grant_document_protected(pg_temp.id('Young')), true, 'one begun within the day is kept, so its file can still arrive');
select is(private.grant_document_protected(pg_temp.id('U2')), true, 'a stored grant document is kept, however old');
set local role service_role;
select is((select array_agg(id order by id) from vault_dispose_due(1000) where kind = 'document' and id in (pg_temp.id('Old'), pg_temp.id('Young'), pg_temp.id('U2'))),
  array[pg_temp.id('Old')], 'the vault''s disposal lists the abandoned one only');
select lives_ok($$select vault_mark_disposed((select f from fx), 'document', pg_temp.id('Old'))$$, 'and its own disposal takes it');
reset role;
select is((select count(*) from vault_documents where id = pg_temp.id('Old')) + (select count(*) from grant_documents where id = pg_temp.id('gOld')),
  0::bigint, 'with no file in Storage, the row and its link are gone');
select is((select count(*) from grant_documents where id = pg_temp.id('gYoung')), 1::bigint, 'the young one stays');
select is((select concat_ws(' ', object_type, before ->> 'workspace_id' = pg_temp.id('Wx')::text, before ->> 'vault_document_id' = pg_temp.id('Old')::text,
                            before ->> 'kind', after is null)
           from audit_log where action = 'grant_document.remove' and object_id = pg_temp.id('gOld')::text),
  'grant_document t t business_plan t', 'the link''s removal is audited, with what it linked (fix round 1)');
-- a pending loan document linked to the workspace is the vault's and the link's: the day's rule is grant evidence's only (fix round 1)
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, cx, 'business_document', 'business-document-2.pdf', 'application/pdf', 10, 'pending', 'staff', f || '/' || gen_random_uuid() from fx;
insert into ids select 'Dp', id from vault_documents where file_name = 'business-document-2.pdf';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'gDp', grant_document_link(pg_temp.id('Wx'), pg_temp.id('Dp'), 'other');
reset role;
update vault_documents set created_at = now() - interval '25 hours' where id = pg_temp.id('Dp');
select is(private.grant_document_protected(pg_temp.id('Dp')), true, 'a linked loan document still pending after a day stays protected');
set local role service_role;
select is((select count(*) from vault_dispose_due(1000) where kind = 'document' and id = pg_temp.id('Dp')), 0::bigint,
  'and the vault''s disposal leaves it alone');
reset role;

-- ---------------------------------------------------------------- an approved disposal audits once, and removes no link

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'P', grant_retention_policy_save(agency, null, 'Agency rule', 'agency', null, null, 1, 'custom_date', 'all', null, true) from fx;
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P'), pg_temp.id('U2'), '2020-01-01', true);
select lives_ok($$select grant_dispose_confirm(pg_temp.id('U2'), 'Retention ended')$$, 'the owner confirms U2''s disposal');
reset role;
select is((select string_agg(action, ',' order by id) from audit_log
           where (action = 'grant_document.dispose' and object_id = pg_temp.id('U2')::text)
              or (action = 'grant_document.remove' and object_id = pg_temp.id('gU2')::text)),
  'grant_document.dispose', 'audited once as a disposal; its link stays, so no removal row');

-- ---------------------------------------------------------------- privileges

select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['public.grant_document_begin(bigint, text, text, integer, bytea, text)', 'public.grant_document_retry(bigint)',
                             'public.grant_scan_status(bigint)', 'public.grant_scan_statuses(bigint[])', 'private.grant_document_stored()',
                             'private.grant_document_removed()']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_document_begin(bigint, text, text, integer, bytea, text) authenticated', 'public.grant_document_retry(bigint) authenticated',
        'public.grant_scan_status(bigint) authenticated', 'public.grant_scan_statuses(bigint[]) authenticated'],
  'the new public functions are callable by authenticated only, the trigger by no API role');
select is((select count(*) from pg_proc p
           where p.proname in ('grant_document_begin', 'grant_document_retry', 'grant_scan_status', 'grant_document_stored', 'vault_document_begin',
                               'vault_open', 'grant_document_protected', 'grant_document_removed', 'grant_scan_statuses')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
  9::bigint, 'every function of this migration is security definer with an empty search_path');

select is(to_regprocedure('private.grant_document_bind_upload(bigint, bigint)'), null, 'the unused binding of Task 2 is gone (fix round 1)');

select * from finish();
rollback;
