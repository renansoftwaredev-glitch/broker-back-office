begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(26);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2i (ruling EN753; C476; task-f1-2h-rereview.md M2): a photo ID for each owner on the client's link. When staff accept a photo
-- ID the client sent on a link (the catalogue's request, not a lender's condition) and the application names more owners than the deal's
-- vault holds IDs, the link gains one further photo ID request per owner still missing, worded with the owner's place ("Photo ID, owner 2
-- of 2"); none while one is already open, none for one owner, none on a link that is off or full. The portal, the email and the held rule
-- then agree. A lender's own photo ID condition is left as F1-2h left it.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan: the lender hub); S = staff on A, with the vault grant.
-- Each deal is named for its case and has one link (token "own-<deal>") asking for the statements (position 1) and a photo ID
-- (position 2), except Lender (Harbor's condition only) and Full (49 statements requests, the photo ID at position 50). F1-2i's own
-- red (EN726): NoFile. Fix round 1 (EN754; task-f1-2i-review.md M1, M3): Resent, Expired, Moved, OtherDeal, NotId, NotStored, LenderOpen,
-- Later, and the lock the trigger takes.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into client_grants (client_id, user_id, kind) select id, '44444444-4444-4444-4444-444444444444', 'vault' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
-- a deal whose applicant has a company with one other contact per share given (each an owner: a whole-number share)
create function pg_temp.deal(p_name text, p_shares int[]) returns bigint language plpgsql as $$
declare
  v_company bigint;
  v_contact bigint;
  v_deal bigint;
begin
  if p_shares is not null then
    insert into public.companies (client_id, name) values (pg_temp.a(), p_name || ' Co') returning id into v_company;
  end if;
  insert into public.contacts (client_id, first_name, email, company_id) values (pg_temp.a(), p_name, lower(p_name) || '@example.test', v_company) returning id into v_contact;
  insert into public.contacts (client_id, first_name, email, company_id, custom)
  select pg_temp.a(), p_name || 'Owner' || n, lower(p_name) || n || '@example.test', v_company, jsonb_build_object('ownership_percent', s)
  from unnest(p_shares) with ordinality u (s, n);
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, v_contact, p_name from public.pipeline_stages s returning id into v_deal;
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  values (pg_temp.a(), v_contact, v_deal, sha256(convert_to('own-' || p_name, 'UTF8')), now() + interval '14 days', now());
  return v_deal;
end $$;
create function pg_temp.link(p_deal text) returns bigint language sql stable as $$
  select l.id from public.document_links l join public.opportunities o on o.id = l.opportunity_id where o.name = p_deal
$$;
create function pg_temp.ask(p_deal text) returns void language sql as $$
  insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key)
  values (pg_temp.a(), pg_temp.link(p_deal), 'document', 1, 'Business bank statements, last 3 months, all pages', 'bank_statement', 'bank_statements'),
         (pg_temp.a(), pg_temp.link(p_deal), 'document', 2, 'A photo ID for each owner', 'identity', 'owner_id')
$$;
create function pg_temp.req(p_deal text, p_title text) returns bigint language sql stable as $$
  select id from public.document_requests where link_id = pg_temp.link(p_deal) and title = p_title
$$;
-- the client uploads a photo ID onto a request (a stored file, as link_document_complete leaves it)
create function pg_temp.upload(p_request bigint) returns void language sql as $$
  with d as (insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
             select l.client_id, l.contact_id, l.opportunity_id, 'identity', 'id-' || (select count(*) + 1 from public.vault_documents) || '.pdf', 'application/pdf', 100,
                    'stored', 'link', l.client_id || '/' || gen_random_uuid()
             from public.document_requests r join public.document_links l on l.id = r.link_id where r.id = p_request returning id)
  update public.document_requests r set status = 'received', vault_document_id = (select id from d), received_at = now() where r.id = p_request
$$;
-- the link's photo ID requests of the catalogue (no condition), in the link's order: "<title>:<status>"
create function pg_temp.ids(p_deal text) returns text language sql stable as $$
  select string_agg(title || ':' || status, ' | ' order by position) from public.document_requests
  where link_id = pg_temp.link(p_deal) and item_key = 'owner_id' and stip_id is null
$$;
create function pg_temp.held(p_deal text) returns boolean language sql stable as $$
  select 'owner_id' = any (private.funding_items_held(pg_temp.a(), (select id from public.opportunities where name = p_deal)))
$$;
create function pg_temp.view(p_deal text) returns jsonb language sql stable as $$
  select public.link_portal_view(pg_temp.a(), sha256(convert_to('own-' || p_deal, 'UTF8')))
$$;
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create temp table messages (name text primary key, id bigint);
grant select, insert on messages to authenticated, service_role;
create function pg_temp.items(p_name text) returns text language sql as $$
  select string_agg(i ->> 'item_key' || ':' || (i ->> 'status'), ',' order by n)
  from jsonb_array_elements(public.client_message_items(pg_temp.a(), (select id from messages where name = p_name)) -> 'items') with ordinality x (i, n)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

select pg_temp.deal('Two', array[50]);
select pg_temp.deal('Three', array[50, 25]);
select pg_temp.deal('Staff', array[40, 20]);
select pg_temp.deal('Solo', null);
select pg_temp.deal('Lender', array[50]);
select pg_temp.deal('Dead', array[50]);
select pg_temp.deal('Full', array[50]);
select pg_temp.deal('NoFile', array[50]);
select pg_temp.deal(d, array[50]) from unnest(array['Resent', 'Expired', 'Moved', 'OtherDeal', 'NotId', 'NotStored', 'LenderOpen', 'Later']) d;
select pg_temp.ask(d) from unnest(array['Two', 'Three', 'Staff', 'Solo', 'Dead', 'NoFile', 'Resent', 'Expired', 'Moved', 'OtherDeal', 'NotId', 'NotStored',
                                         'LenderOpen', 'Later']) d;
insert into document_requests (client_id, link_id, kind, position, title, class, item_key)
  select pg_temp.a(), pg_temp.link('Full'), 'document', n, 'Statement ' || n, 'bank_statement', 'bank_statements' from generate_series(1, 49) n
  union all select pg_temp.a(), pg_temp.link('Full'), 'document', 50, 'A photo ID for each owner', 'identity', 'owner_id';
update document_links set revoked_at = now() where id = pg_temp.link('Dead');
-- Staff: staff stored one owner's ID on the deal themselves
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select o.client_id, o.contact_id, o.id, 'identity', 'staff-id-1.pdf', 'application/pdf', 100, 'stored', 'staff', o.client_id || '/' || gen_random_uuid()
  from opportunities o where o.name = 'Staff';
select pg_temp.upload(pg_temp.req(d, 'A photo ID for each owner'))
from unnest(array['Two', 'Three', 'Staff', 'Solo', 'Dead', 'Full', 'Resent', 'Expired', 'Moved', 'LenderOpen', 'Later']) d;

-- ---------------------------------------------------------------- (a) Two owners: Dana's ID accepted asks for the second owner's

select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Two', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Two'), 'A photo ID for each owner:accepted | Photo ID, owner 2 of 2:needed',
  'Two: accepting Dana''s photo ID asks the link for the second owner''s, worded with the owner''s place');
select is((select jsonb_build_object('kind', kind, 'class', class, 'item_key', item_key, 'stip_id', stip_id, 'position', position, 'reason', reason)
           from document_requests where id = pg_temp.req('Two', 'Photo ID, owner 2 of 2')),
  '{"kind": "document", "class": "identity", "item_key": "owner_id", "stip_id": null, "position": 3, "reason": null}'::jsonb,
  '... a catalogue photo ID request, after the link''s last item');
select is(pg_temp.held('Two'), false, '... the vault still holds one ID of two');
select is(jsonb_build_object('owner_ids', (select count(*) from jsonb_array_elements(pg_temp.view('Two') -> 'items') i where i ->> 'item_key' = 'owner_id'),
                             'all_accepted', pg_temp.view('Two') -> 'file' -> 'items_accepted_at'),
  '{"owner_ids": 2, "all_accepted": null}'::jsonb, '... the portal shows the new card and the file is not "documents in"');
select pg_temp.as_s();
select lives_ok($$insert into messages select 'two', public.client_message_approve((select id from opportunities where name = 'Two'), 'documents_missing', '{}', '{owner_id}', true)$$,
  '... staff can approve the documents email: the link still asks for something');
reset role;
set local role service_role;
select is(pg_temp.items('two'), 'owner_id:accepted,owner_id:needed', '... and the email asks for the second ID: 1 of 2 still missing');
reset role;

-- no duplicate: accepting the same file again adds nothing while the second owner's request is open
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Two', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Two'), 'A photo ID for each owner:accepted | Photo ID, owner 2 of 2:needed', 'Two: no duplicate while one is open');

-- the second owner's ID: nothing more is asked, and the item is held
select pg_temp.upload(pg_temp.req('Two', 'Photo ID, owner 2 of 2'));
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Two', 'Photo ID, owner 2 of 2'), 'accepted', null);
reset role;
select is(array[pg_temp.ids('Two'), pg_temp.held('Two')::text], array['A photo ID for each owner:accepted | Photo ID, owner 2 of 2:accepted', 'true'],
  'Two: the second ID accepted asks nothing more, and the vault holds the item');

-- ---------------------------------------------------------------- Three owners; staff's own ID; one owner

select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Three', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Three'), 'A photo ID for each owner:accepted | Photo ID, owner 2 of 3:needed | Photo ID, owner 3 of 3:needed',
  'Three: one request per owner still missing');
select pg_temp.upload(pg_temp.req('Three', 'Photo ID, owner 3 of 3'));
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Three', 'Photo ID, owner 3 of 3'), 'accepted', null);
reset role;
select is(pg_temp.ids('Three'), 'A photo ID for each owner:accepted | Photo ID, owner 2 of 3:needed | Photo ID, owner 3 of 3:accepted',
  'Three: the third owner''s ID accepted first adds nothing: the second owner''s is still open');

select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Staff', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Staff'), 'A photo ID for each owner:accepted | Photo ID, owner 3 of 3:needed',
  'Staff: an ID staff stored counts, so three owners with two IDs ask for one more');

select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Solo', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Solo'), 'A photo ID for each owner:accepted', 'Solo: the application names one owner: nothing more is asked');

-- ---------------------------------------------------------------- a link that is off, or full

select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Dead', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Dead'), 'A photo ID for each owner:accepted', 'Dead: a link turned off gains nothing (the deal page asks again on a new link)');
select pg_temp.as_s();
select lives_ok(format('select public.document_request_review(%s, ''accepted'', null)', pg_temp.req('Full', 'A photo ID for each owner')),
  'Full: the acceptance itself still goes through on a link that already asks for 50 items');
reset role;
select is(pg_temp.ids('Full'), 'A photo ID for each owner:accepted', '... and the full link gains nothing');

-- NoFile: a request set accepted with no photo ID stored on the deal (a raw update; the review always has one) asks for nothing
update document_requests set status = 'accepted' where id = pg_temp.req('NoFile', 'A photo ID for each owner');
select is(pg_temp.ids('NoFile'), 'A photo ID for each owner:accepted', 'NoFile: an acceptance with no photo ID on the deal asks for nothing');

-- ---------------------------------------------------------------- fix round 1 (EN754, M3): the open count, the link, the file

-- Resent (the review's sequence): Dana's ID accepted; Ravi's uploaded on owner 2 of 2; Dana's sent back and re-sent; Dana's accepted again
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Resent', 'A photo ID for each owner'), 'accepted', null);
reset role;
select pg_temp.upload(pg_temp.req('Resent', 'Photo ID, owner 2 of 2'));
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Resent', 'A photo ID for each owner'), 'replace', 'The photo is blurry');
reset role;
select pg_temp.upload(pg_temp.req('Resent', 'A photo ID for each owner'));
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Resent', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Resent'), 'A photo ID for each owner:accepted | Photo ID, owner 2 of 2:received',
  'Resent: Dana''s ID accepted again asks nothing while Ravi''s waits for review (received counts as open)');
-- ... and while Ravi's is sent back (replace counts as open)
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Resent', 'Photo ID, owner 2 of 2'), 'replace', 'The photo is cut off');
select public.document_request_review(pg_temp.req('Resent', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Resent'), 'A photo ID for each owner:accepted | Photo ID, owner 2 of 2:replace',
  'Resent: nor while Ravi''s is sent back to replace');

-- Expired: the link ran out; Moved: the deal is no longer the link contact's (another contact of the company took it; two owners still)
update document_links set expires_at = now() - interval '1 minute' where id = pg_temp.link('Expired');
insert into contacts (client_id, first_name, email, company_id) select client_id, 'MovedNew', 'movednew@example.test', company_id from contacts where first_name = 'Moved';
update opportunities set contact_id = (select id from contacts where first_name = 'MovedNew') where name = 'Moved';
select pg_temp.as_s();
select public.document_request_review(pg_temp.req(d, 'A photo ID for each owner'), 'accepted', null) from unnest(array['Expired', 'Moved']) d;
reset role;
select is(array[pg_temp.ids('Expired'), pg_temp.ids('Moved')], array['A photo ID for each owner:accepted', 'A photo ID for each owner:accepted'],
  'Expired, Moved: a link past its expiry, or whose deal another contact holds now, gains nothing');

-- the accepted request's file is not a stored photo ID on the deal (raw updates): on the contact only, of another class, not stored yet
insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select o.client_id, o.contact_id, case when o.name = 'OtherDeal' then null else o.id end, case when o.name = 'NotId' then 'business_document' else 'identity' end,
         'file-' || o.id || '.pdf', 'application/pdf', 100, case when o.name = 'NotStored' then 'pending' else 'stored' end, 'link', o.client_id || '/' || gen_random_uuid()
  from opportunities o where o.name in ('OtherDeal', 'NotId', 'NotStored');
update document_requests r set status = 'accepted', received_at = now(),
  vault_document_id = (select d.id from vault_documents d where d.file_name = 'file-' || (select l.opportunity_id from document_links l where l.id = r.link_id) || '.pdf')
  where r.id in (select pg_temp.req(d, 'A photo ID for each owner') from unnest(array['OtherDeal', 'NotId', 'NotStored']) d);
select is(array[pg_temp.ids('OtherDeal'), pg_temp.ids('NotId'), pg_temp.ids('NotStored')],
  array['A photo ID for each owner:accepted', 'A photo ID for each owner:accepted', 'A photo ID for each owner:accepted'],
  'OtherDeal, NotId, NotStored: a file not on the deal, not a photo ID, or not stored asks for nothing');

-- Later: a third owner is added after the second owner's request; Dana's ID accepted again asks for the new owner, numbered after the open one
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Later', 'A photo ID for each owner'), 'accepted', null);
reset role;
insert into contacts (client_id, first_name, email, company_id, custom)
  select client_id, 'LaterOwner2', 'later2@example.test', company_id, '{"ownership_percent": 10}' from contacts where first_name = 'Later';
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Later', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Later'), 'A photo ID for each owner:accepted | Photo ID, owner 2 of 2:needed | Photo ID, owner 3 of 3:needed',
  'Later: an owner added later is asked on the next acceptance, numbered after the request still open');

-- ---------------------------------------------------------------- (c) a lender's own photo ID condition, as F1-2h left it

insert into lenders (client_id, name, class, status) select id, 'Harbor', 'term', 'active' from clients;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '2 days', '{}' from opportunities o, lenders l where o.name = 'Lender';
insert into submission_stips (client_id, submission_id, title, item_key, status)
  select client_id, id, 'A photo ID for each owner, please', 'owner_id', 'requested' from submissions;
select pg_temp.as_s();
select public.stips_ask_client(array(select id from submission_stips), now() + interval '14 days', now() + interval '3 days');
reset role;
select pg_temp.upload((select id from document_requests where stip_id is not null));
select pg_temp.as_s();
select public.document_request_review((select id from document_requests where stip_id is not null), 'accepted', null);
reset role;
select is(array[(select string_agg(kind || ':' || status, ',') from document_requests where link_id = pg_temp.link('Lender')), (select status from submission_stips)],
  array['stip:accepted', 'received'], 'Lender: accepting Harbor''s photo ID condition answers it and adds no catalogue request to the link');

-- LenderOpen: Harbor's photo ID condition waits on the same link; Dana's catalogue ID accepted still asks for the second owner's (a lender's
-- condition never counts as an owner's request)
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '2 days', '{}' from opportunities o, lenders l where o.name = 'LenderOpen';
insert into submission_stips (client_id, submission_id, title, item_key, status)
  select u.client_id, u.id, 'A photo ID, please', 'owner_id', 'requested' from submissions u join opportunities o on o.id = u.opportunity_id where o.name = 'LenderOpen';
select pg_temp.as_s();
select public.stips_ask_client(array(select id from submission_stips where title = 'A photo ID, please'), now() + interval '14 days', now() + interval '3 days');
select public.document_request_review(pg_temp.req('LenderOpen', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(array[pg_temp.ids('LenderOpen'), (select string_agg(kind || ':' || status, ',') from document_requests where link_id = pg_temp.link('LenderOpen') and stip_id is not null)],
  array['A photo ID for each owner:accepted | Photo ID, owner 2 of 2:needed', 'stip:needed'],
  'LenderOpen: a lender''s open photo ID condition on the link does not stop the second owner''s request');

-- ---------------------------------------------------------------- fix round 1 (EN754, M1): the lock

-- the trigger takes the link row lock stip_ask_client and offer_publish take before they read the last position, not an advisory key of its
-- own (which a colleague's append could not see); an advisory lock would still be held here, as every acceptance above ran in this transaction
select is((select count(*)::int from pg_locks x
            cross join (select hashtextextended('owner_id_requests:' || pg_temp.link(d), 0) as k from unnest(array['Two', 'Three', 'Resent', 'Later']) d) h
            where x.locktype = 'advisory' and x.pid = pg_backend_pid() and x.objsubid = 1
              and x.classid::bigint = (h.k >> 32) & 4294967295 and x.objid::bigint = h.k & 4294967295), 0,
  'the acceptances took no advisory lock of the trigger''s own: it locks the link row, as the other appenders do');

-- ---------------------------------------------------------------- (d) security

select is((select array_agg(p.proname::text || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ','), '') order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('funding_owner_ids', 'owner_id_requests_add')),
  array['funding_owner_ids:false:search_path=""', 'owner_id_requests_add:true:search_path=""'],
  'the owner count is a private helper and the trigger a definer, each with search_path ''''');
select is((select coalesce(bool_or(has_function_privilege(r, p.oid, 'execute')), true)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           cross join unnest(array['anon', 'authenticated', 'service_role']) r
           where n.nspname = 'private' and p.proname in ('funding_owner_ids', 'owner_id_requests_add')),
  false, 'no API role can run either');

select * from finish();
rollback;
