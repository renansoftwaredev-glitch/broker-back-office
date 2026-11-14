begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(76);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 2 (spec §4.3, §7.2, §8, §11; R1, F3): vault documents bound to one company, linked to that company's grant
-- workspace, opened by the workspace's staff, and the agency's rule for files not scanned for malware. Fixtures (superuser; rolled back):
-- agency 1: O owner, S1 and S2 staff assigned to client F (funding pack), S3 staff on F with F's vault grant; companies X and Y in F
-- with contacts cX and cY, a deal of X with no contact and a deal of Y whose contact is cX. Agency 2: O2 owner of client G, with company
-- Z. F's vault documents: Dx (cX, stored, with its secret row), Dy (cY), Dn (no contact, no deal), Dd (X's deal), Dxy (cX on Y's deal),
-- and cX's identity document Di, bank statement Db and disposed document Dp; and a value whose id is Dx's id. Workspaces Wx (S1, S3)
-- and Wy (S2).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666')) v (u)
  where c.name = 'F';
insert into client_grants (client_id, user_id, kind) select id, '55555555-5555-5555-5555-555555555555', 'vault' from clients where name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('X'), ('Y')) v (n) where c.name = 'F';
insert into companies (client_id, name) select id, 'Z' from clients where name = 'G';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || name from companies where name in ('X', 'Y');
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'F';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind) select client_id, id, 'open', 'Open', 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, company_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, 'deal ' || k.name from pipeline_stages s join companies k on k.client_id = s.client_id;
update opportunities set contact_id = (select id from contacts where first_name = 'cX') where name = 'deal Y';
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select c.id, v.contact, v.deal, 'business_document', 'business-document-' || v.n || '.pdf', 'application/pdf', 10, 'stored', 'staff',
         c.id || '/' || gen_random_uuid()
  from clients c, (values
    (1, (select id from contacts where first_name = 'cX'), null::bigint),
    (2, (select id from contacts where first_name = 'cY'), null),
    (3, null, null),
    (4, null, (select id from opportunities where name = 'deal X')),
    (5, (select id from contacts where first_name = 'cX'), (select id from opportunities where name = 'deal Y'))) v (n, contact, deal)
  where c.name = 'F';
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, disposed_at, source, storage_path)
  select k.client_id, k.id, v.class, v.name, 'application/pdf', 10, v.status, case when v.status = 'disposed' then now() end, 'staff',
         k.client_id || '/' || gen_random_uuid()
  from contacts k, (values ('identity', 'identity-1.pdf', 'stored'), ('bank_statement', 'bank-statement-1.pdf', 'stored'),
                           ('business_document', 'business-document-6.pdf', 'disposed')) v (class, name, status)
  where k.first_name = 'cX';
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  select client_id, id, '\x01aa', 'v1' from vault_documents where file_name = 'business-document-1.pdf';
insert into vault_values (id, client_id, contact_id, kind, last4) overriding system value
  select id, client_id, contact_id, 'ssn', '6789' from vault_documents where file_name = 'business-document-1.pdf';
insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version) select client_id, id, '\x01bb', '\x01cc', 'v1' from vault_values;

create temp table fx as
select (select id from clients where name = 'F') as f, (select agency_id from clients where name = 'F') as agency,
       (select id from companies where name = 'X') as x, (select id from companies where name = 'Y') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy,
       (select id from vault_documents where file_name = 'business-document-1.pdf') as dx,
       (select id from vault_documents where file_name = 'business-document-2.pdf') as dy,
       (select id from vault_documents where file_name = 'business-document-3.pdf') as dn,
       (select id from vault_documents where file_name = 'business-document-4.pdf') as dd,
       (select id from vault_documents where file_name = 'business-document-5.pdf') as dxy,
       (select id from vault_documents where file_name = 'identity-1.pdf') as di,
       (select id from vault_documents where file_name = 'bank-statement-1.pdf') as db,
       (select id from vault_documents where file_name = 'business-document-6.pdf') as dp;
grant select on fx to authenticated;
-- the workspaces and links the tests make, by name
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated;

-- aal2 claims with a TOTP entry (vault_open's MFA rule) unless p_totp is false
create function pg_temp.as_user(p_id text, p_aal text default 'aal2', p_totp boolean default true) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal, 'amr',
    case when p_totp then jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)) else '[]' end)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text, boolean) to authenticated;
-- the newest access log row, as superuser
create function pg_temp.last_log() returns text language sql as $$
  select concat(l.user_id, ':', l.item_kind, ':', l.action, ':', l.reason, ':', l.refusal) from public.vault_access_log l order by l.id desc limit 1
$$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555555']::uuid[])
  from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['66666666-6666-6666-6666-666666666666']::uuid[]) from fx;

-- ---------------------------------------------------------------- "Use as grant evidence": only the workspace's own company (R1)

-- ruling T2-a: a link opens the document to the workspace's staff, so an existing document is linked only with the vault power
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select dx from fx), 'business_plan')$$, '42501',
  'Only owners, admins and staff with the vault grant can use an existing vault document as grant evidence.',
  'a staffer without the vault grant cannot link an existing document of X');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$insert into ids select 'gDx', grant_document_link(pg_temp.id('Wx'), (select dx from fx), 'business_plan')$$,
  'X doc links to X workspace');
select lives_ok($$insert into ids select 'gDd', grant_document_link(pg_temp.id('Wx'), (select dd from fx), 'project_budget')$$,
  'a document on X''s deal with no contact links too');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select dy from fx), 'business_plan')$$, 'GR001', null,
  'Y doc refused for X workspace');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select dn from fx), 'other')$$, 'GR001', null, 'doc with no company refused');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select dxy from fx), 'other')$$, 'GR001', null,
  'X''s contact on Y''s deal is refused: the deal makes it Y''s too');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), -1, 'other')$$, 'GR001', null, 'a document that does not exist reads the same');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select dx from fx), 'other')$$, '23505', null, 'a document links to a workspace once');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select di from fx), 'other')$$, '22023',
  'This kind of document cannot be used as grant evidence.', 'an owner cannot use an identity document');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select dp from fx), 'other')$$, '22023', 'This document has been disposed of.',
  'nor a disposed one');
select is((select scan_status || ' ' || text_status || ' ' || kind || ' ' || (linked_by = '11111111-1111-1111-1111-111111111111')
           || ' ' || (unscanned_ack_at is null) from grant_documents where vault_document_id = (select dx from fx)),
  'unscanned pending business_plan true true', 'new link is unscanned, never clean; its text waits; it says who linked it');
select is((select company_id from vault_documents where id = (select dx from fx)), (select x from fx), 'the link binds the document to X');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$insert into ids select 'gDb', grant_document_link(pg_temp.id('Wx'), (select db from fx), 'financial_statement')$$,
  'a staffer with the vault grant links a bank statement');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array_agg(vault_document_id order by id) from grant_documents),
  array[(select dx from fx), (select dd from fx), (select db from fx)], 'S1 sees the links of X''s workspace');
select throws_ok($$insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, x, pg_temp.id('Wx'), dn, 'other' from fx$$,
  '42501', null, 'members write links only through the functions');

select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_documents), 0::bigint, 'S2 sees no link of X''s workspace');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select dn from fx), 'other')$$, '42501', null, 'S2 cannot link into X''s workspace');
select throws_ok($$select grant_document_link(pg_temp.id('Wy'), (select dx from fx), 'other')$$, 'GR001', null, 'nor take X''s document into Y''s');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select dn from fx), 'other')$$, '42501', null, 'another agency cannot link');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select grant_document_link(pg_temp.id('Wy'), (select dy from fx), 'other')$$, '42501', null, 'nor an owner without MFA');
reset role;
select is((select array_agg(action || ' ' || (after ->> 'vault_document_id') order by id) from audit_log where object_type = 'grant_document'),
  array['grant_document.link ' || (select dx from fx), 'grant_document.link ' || (select dd from fx), 'grant_document.link ' || (select db from fx)],
  'each link is audited');

-- ---------------------------------------------------------------- the keys hold for every writer (as superuser)

select throws_ok($$insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, x, pg_temp.id('Wx'), dy, 'other' from fx$$,
  '23503', null, 'FK refuses a raw insert across companies'); -- Dy has no company yet here
select throws_ok($$insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, x, pg_temp.id('Wy'), dd, 'other' from fx$$,
  '23503', null, 'FK refuses a raw insert into another company''s workspace');
select throws_ok($$insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, null, pg_temp.id('Wx'), dn, 'other' from fx$$,
  '23502', null, 'a link always names its company');
select throws_ok($$update vault_documents set company_id = (select y from fx) where id = (select dx from fx)$$, 'GR002', null,
  'linked doc cannot change company');
select throws_ok($$update vault_documents set company_id = null where id = (select dx from fx)$$, 'GR002', null, '... nor lose it');
select lives_ok($$update vault_documents set company_id = (select y from fx) where id = (select dy from fx)$$,
  'an unlinked document''s company can be set');
select throws_ok($$insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, x, pg_temp.id('Wx'), dy, 'other' from fx$$,
  '23503', null, 'Dy now bound to Y: a raw insert naming X finds no X document');
select throws_ok($$insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) select f, y, pg_temp.id('Wx'), dy, 'other' from fx$$,
  '23503', null, '... and naming Y finds no Y workspace');
select throws_ok($$update vault_documents set company_id = (select id from companies where name = 'Z') where id = (select dn from fx)$$,
  '23503', null, 'a document''s company is a company of its own client');

-- ---------------------------------------------------------------- who reaches a linked document (private.grant_document_reachable)

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(private.grant_document_reachable((select dx from fx)), true, 'S1 reaches Dx');
select is(private.grant_document_reachable((select dy from fx)), false, 'S1 does not reach Dy, which no workspace of S1 links');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(private.grant_document_reachable((select dx from fx)), false, 'S2 does not');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444', 'aal1');
select is(private.grant_document_reachable((select dx from fx)), false, 'nor S1 without MFA');

-- ---------------------------------------------------------------- vault_open: staff open the documents linked to their workspaces (§8)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(vault_open('document', (select dx from fx), 'review', null) ->> 'ok', 'true', 'S1, with no vault grant, opens Dx through X''s workspace');
reset role;
select is(pg_temp.last_log(), '44444444-4444-4444-4444-444444444444:document:download:review:', '... and the open is logged with the reason');
set local role authenticated;
select is(vault_open('document', (select dy from fx), 'review', null) ->> 'code', 'NO_ACCESS', 'but not Dy, which no workspace of S1 links');
select is(vault_open('value', (select dx from fx), 'review', null) ->> 'code', 'NO_ACCESS', 'nor the value whose id is Dx''s: a link opens documents only');
select is(vault_open('document', (select dx from fx), 'other', null) ->> 'code', 'REASON', 'the reason rule still holds');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444', 'aal2', false);
select is(vault_open('document', (select dx from fx), 'review', null) ->> 'code', 'STEP_UP', '... and the MFA rule');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(vault_open('document', (select dx from fx), 'review', null), '{"ok": false, "code": "NO_ACCESS"}'::jsonb,
  'S2 is refused Dx with the vault''s own no-access answer');
reset role;
-- QF-3 fix round 1 (Minor 3): S2 is a member assigned to F, so the refusal is in F's log, without the reason, as any member's is
select is(pg_temp.last_log(), '66666666-6666-6666-6666-666666666666:document:failed_attempt::NO_ACCESS', '... logged as any member''s refusal is');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(vault_open('document', (select dx from fx), 'review', null), '{"ok": false, "code": "NO_ACCESS"}'::jsonb, 'another agency is refused Dx');
reset role;
select is((select count(*) from vault_access_log where user_id = '22222222-2222-2222-2222-222222222222'), 0::bigint,
  '... and writes no log row in F (QF-3 SA3)');

-- ---------------------------------------------------------------- the agency's rule for files not scanned for malware (§7.2, F3)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from grant_settings), 0::bigint, 'no rule saved yet: the default, ask, applies');
select throws_ok($$select grant_settings_save((select agency from fx), 'allow')$$, 'GR004', null, 'staff cannot change the policy');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_settings_save((select agency from fx), 'allow')$$, '42501', null, 'another agency cannot either');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_settings_save((select agency from fx), 'block')$$, 'an owner chooses block');
select throws_ok($$select grant_settings_save((select agency from fx), 'sometimes')$$, '23514', null, 'a rule not on the list is refused');
select throws_ok($$update grant_settings set unscanned_policy = 'allow'$$, '42501', null, 'the rule changes only through grant_settings_save');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select grant_settings_save((select agency from fx), 'allow')$$, '42501', null, 'nor an owner without MFA');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_settings), 0::bigint, 'another agency does not read this agency''s rule');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select unscanned_policy || ' ' || (updated_by = '11111111-1111-1111-1111-111111111111') from grant_settings), 'block true',
  'staff read the rule and who set it');
select throws_ok($$select grant_document_read_unscanned(pg_temp.id('gDx'))$$, 'GR010', null, 'block policy refuses');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_settings_save(agency, 'ask') from fx;
select grant_settings_save(agency, 'ask') from fx;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_document_read_unscanned(pg_temp.id('gDx'))$$, '42501', null, 'S2 cannot choose for a document of X''s workspace');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_document_read_unscanned(pg_temp.id('gDx'))$$, 'under ask, S1 chooses Read it anyway');
select lives_ok($$select grant_document_read_unscanned(pg_temp.id('gDx'))$$, '... and choosing again changes nothing');
select is((select (unscanned_ack_by = '44444444-4444-4444-4444-444444444444') || ' ' || (unscanned_ack_at is not null) || ' ' || scan_status
           from grant_documents where id = pg_temp.id('gDx')),
  'true true unscanned', 'who chose and when are recorded, and the file is still unscanned');
reset role;
update grant_documents set scan_status = 'infected' where id = pg_temp.id('gDd');
set local role authenticated;
select throws_ok($$select grant_document_read_unscanned(pg_temp.id('gDd'))$$, '22023', 'only an unscanned file is read this way',
  'an infected file is never read');
reset role;
-- Task 4: only grant_dispose_confirm disposes of a linked document (GR003 otherwise); the fixture takes its flag for this one update
select set_config('app.grant_disposing', 'on', true);
update vault_documents set status = 'disposed', disposed_at = now() where id = (select db from fx);
select set_config('app.grant_disposing', '', true);
set local role authenticated;
select throws_ok($$select grant_document_read_unscanned(pg_temp.id('gDb'))$$, '22023', 'This document has been disposed of.',
  'nor a disposed one');
reset role;
select is((select array_agg(action || ' ' || coalesce(before::text, '-') || ' ' || after::text order by id) from audit_log
           where action in ('grant_settings.save', 'grant_document.read_unscanned')),
  array['grant_settings.save {"unscanned_policy": "ask"} {"unscanned_policy": "block"}',
        'grant_settings.save {"unscanned_policy": "block"} {"unscanned_policy": "ask"}',
        'grant_document.read_unscanned - {"unscanned_policy": "ask"}'],
  'each change of the rule and the choice are audited once');

-- ---------------------------------------------------------------- a new grant upload (private.grant_document_bind_upload; Task 11 calls it)

select lives_ok($$insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, 'grant_evidence', 'grant-evidence-1.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 10, 'pending', 'staff',
         f || '/' || gen_random_uuid() from fx$$, 'the vault takes grant evidence as a DOCX');
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, cy, 'grant_evidence', 'grant-evidence-2.pdf', 'application/pdf', 10, 'pending', 'staff', f || '/' || gen_random_uuid() from fx;
insert into ids select 'Du', id from vault_documents where file_name = 'grant-evidence-1.docx';
insert into ids select 'Du2', id from vault_documents where file_name = 'grant-evidence-2.pdf';
-- a grant_evidence row on cX that no binding gave a company
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, cx, 'grant_evidence', 'grant-evidence-4.pdf', 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid() from fx;
insert into ids select 'Du3', id from vault_documents where file_name = 'grant-evidence-4.pdf';
select throws_ok($$insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, 'grant_evidence', 'grant-evidence-3.docm', 'application/vnd.ms-word.document.macroEnabled.12', 10, 'pending', 'staff',
         f || '/' || gen_random_uuid() from fx$$, '23514', null, 'but not a macro-enabled one');

select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select private.grant_document_bind_upload(pg_temp.id('Wx'), pg_temp.id('Du'))$$, '42501', null, 'S2 cannot bind into X''s workspace');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select private.grant_document_bind_upload(pg_temp.id('Wx'), pg_temp.id('Du'))$$,
  'an upload with no contact takes the workspace''s company');
select is((select company_id from vault_documents where id = pg_temp.id('Du')), (select x from fx), '... X');
select lives_ok($$insert into ids select 'gDu', grant_document_link(pg_temp.id('Wx'), pg_temp.id('Du'), 'registration')$$,
  'and then any staff of the workspace links it, without the vault grant');
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), pg_temp.id('Du3'), 'other')$$, '42501', null,
  'but a grant_evidence row no binding gave a company is an existing document: it needs the vault grant');
select throws_ok($$select private.grant_document_bind_upload(pg_temp.id('Wx'), pg_temp.id('Du2'))$$, 'GR001', null,
  'an upload on Y''s contact is refused');
select throws_ok($$select private.grant_document_bind_upload(pg_temp.id('Wx'), (select dn from fx))$$, 'GR001', null,
  'an existing document of another class is refused: it links instead');
select is((select array_agg(action || ' ' || object_id order by id) from audit_log where action = 'grant_document.upload'),
  array['grant_document.upload ' || pg_temp.id('Du')], 'the binding is audited');

-- ---------------------------------------------------------------- an archived workspace takes no link and reads nothing

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_workspace_archive(pg_temp.id('Wx'));
select throws_ok($$select grant_document_link(pg_temp.id('Wx'), (select dn from fx), 'other')$$, '22023', 'This grant workspace is archived.',
  'an archived workspace takes no link');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_document_read_unscanned(pg_temp.id('gDx'))$$, '22023', 'This grant workspace is archived.',
  'and reads no unscanned file');
reset role;

-- ---------------------------------------------------------------- privileges

select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['private.grant_document_reachable(bigint)', 'private.grant_document_bind_upload(bigint, bigint)',
                             'private.vault_document_company_kept()']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  null, 'no API role calls this migration''s private functions');
select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['public.grant_document_link(bigint, bigint, text)', 'public.grant_document_read_unscanned(bigint)',
                             'public.grant_settings_save(bigint, text)', 'public.vault_open(text, bigint, text, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_document_link(bigint, bigint, text) authenticated', 'public.grant_document_read_unscanned(bigint) authenticated',
        'public.grant_settings_save(bigint, text) authenticated', 'public.vault_open(text, bigint, text, text) authenticated'],
  'the public functions are callable by authenticated only (not anon, not the service role)');
select is((select count(*) from pg_proc p
           where p.proname in ('grant_document_link', 'grant_document_read_unscanned', 'grant_settings_save', 'grant_document_reachable',
                               'grant_document_bind_upload', 'vault_document_company_kept', 'vault_open')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
  7::bigint, 'every function of this migration is security definer with an empty search_path');

select * from finish();
rollback;
