begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(12);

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
  select l.id from public.document_links l join public.opportunities o on o.id = l.opportunity_id where o.name = p_deal and l.contact_id = o.contact_id -- the applicant's (F2-J: an owner has a link of their own)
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

-- ---------------------------------------------------------------- (a) Two owners: Dana's ID accepted; the second owner's ID on their own link

-- Task F2-J (ruling EN941, 7): the applicant's link asks only for the applicant's own photo ID; each other owner's ID is asked on that owner's
-- own link (owner_link_ask). F1-2i's trigger, which added "Photo ID, owner 2 of 2" to the applicant's link, is gone.
select pg_temp.as_s();
select public.document_request_review(pg_temp.req('Two', 'A photo ID for each owner'), 'accepted', null);
reset role;
select is(pg_temp.ids('Two'), 'A photo ID for each owner:accepted', 'Two: accepting Dana''s photo ID adds no other owner''s request to her link');
select is(pg_temp.held('Two'), false, '... the vault still holds one ID of two');
select is(jsonb_build_object('owner_ids', (select count(*) from jsonb_array_elements(pg_temp.view('Two') -> 'items') i where i ->> 'item_key' = 'owner_id'),
                             'all_accepted', pg_temp.view('Two') -> 'file' -> 'items_accepted_at'),
  '{"owner_ids": 1, "all_accepted": null}'::jsonb, '... her portal shows only her own card, and the file is not "documents in"');
select pg_temp.as_s();
select throws_ok($$select public.client_message_approve((select id from opportunities where name = 'Two'), 'documents_missing', '{}', '{owner_id}', true)$$,
  '22023', 'We already have everything this message asks for.', '... so no documents email asks her for another owner''s ID');
-- the second owner is asked on their own link, which asks for their own photo ID
select set_config('f2j.owner_link', public.owner_link_ask((select id from opportunities where name = 'Two'), (select id from contacts where first_name = 'TwoOwner1'))::text, true);
reset role;
select is((select string_agg(coalesce(item_key, kind) || ':' || title, ' | ' order by position) from document_requests where link_id = current_setting('f2j.owner_link')::bigint),
  'details:Your identity numbers (secure) | owner_id:Your photo ID | application:Review and sign your copy of the application',
  'Two: the second owner''s own link asks for their own photo ID');
select pg_temp.upload((select id from document_requests where link_id = current_setting('f2j.owner_link')::bigint and item_key = 'owner_id'));
select pg_temp.as_s();
select public.document_request_review((select id from document_requests where link_id = current_setting('f2j.owner_link')::bigint and item_key = 'owner_id'), 'accepted', null);
reset role;
select is(array[pg_temp.ids('Two'), pg_temp.held('Two')::text], array['A photo ID for each owner:accepted', 'true'],
  'Two: the second owner''s ID accepted on their link: Dana''s link unchanged, and the vault holds the item');

-- ---------------------------------------------------------------- every other case: the applicant's link gains nothing

select pg_temp.as_s();
select public.document_request_review(pg_temp.req(d, 'A photo ID for each owner'), 'accepted', null)
from unnest(array['Three', 'Staff', 'Solo', 'Dead', 'Resent', 'Expired', 'Moved', 'Later', 'LenderOpen']) d;
select lives_ok(format('select public.document_request_review(%s, ''accepted'', null)', pg_temp.req('Full', 'A photo ID for each owner')),
  'Full: the acceptance itself still goes through on a link that already asks for 50 items');
reset role;
select is((select array_agg(pg_temp.ids(d) order by d) from unnest(array['Three', 'Staff', 'Solo', 'Dead', 'Full', 'Resent', 'Expired', 'Moved', 'Later', 'LenderOpen']) d),
  array_fill('A photo ID for each owner:accepted'::text, array[10]),
  'Three owners, staff''s own ID, one owner, a link off or full, expired or moved, an owner added later, a lender''s open condition: the link gains nothing');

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

-- ---------------------------------------------------------------- (d) security

select hasnt_function('private', 'owner_id_requests_add', 'F2-J: the trigger that added other owners'' IDs to the applicant''s link is gone');
select is((select array_agg(p.proname::text || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ','), '') order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname = 'funding_owner_ids'),
  array['funding_owner_ids:false:search_path=""'], 'the owner count is a private helper with search_path ''''');
select is((select coalesce(bool_or(has_function_privilege(r, p.oid, 'execute')), true)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           cross join unnest(array['anon', 'authenticated', 'service_role']) r
           where n.nspname = 'private' and p.proname = 'funding_owner_ids'),
  false, 'no API role can run it');

select * from finish();
rollback;
