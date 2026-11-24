begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(14);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2j (ruling EN758; C480, task-f1-8-review.md M3, the lane 1 part): the deal page's Remind of an item whose open request on the
-- link is the catalogue's (F1-2i's "Photo ID, owner 2 of 2") while a lender's condition of that key is still Requested is approved with
-- the stip template (the band counts the condition). The link asks the key only as a catalogue request, so client_message_approve refused
-- it with FN010. Now the message goes with the template of the open request's kind: the documents email, which lists the catalogue's
-- requests; a key a link asks as a lender's item keeps the stip email, and a key no link asks is still refused.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan: the lender hub); S = staff on A with the vault grant.
-- Each deal's applicant has a company with one more owner (a 50% share) and one link (token "kind-<deal>") asking for the catalogue's
-- photo ID. CoOwner: the applicant's ID accepted (so F1-2i adds "Photo ID, owner 2 of 2", needed), then Harbor asks a photo ID condition,
-- Requested (not asked on the link). Asked: the same, but Harbor's condition is asked on the link as a lender's item. Solo: one owner only,
-- so the accepted photo ID asks nothing more, and Harbor's condition is Requested. Fix round 2 (EN763, task-f1-2j-review.md M1): on Asked,
-- a catalogue voided check is asked too (mixed keys), then the client sends Harbor's photo ID (a lender's item received).
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into client_grants (client_id, user_id, kind) select id, '44444444-4444-4444-4444-444444444444', 'vault' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into lenders (client_id, name, class, status) select id, 'Harbor', 'term', 'active' from clients;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.deal_id(p_deal text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_deal $$;
create function pg_temp.link(p_deal text) returns bigint language sql stable as $$
  select l.id from public.document_links l join public.opportunities o on o.id = l.opportunity_id where o.name = p_deal
$$;
-- a co-owner deal: the applicant, one more owner of the company, the link asking for the catalogue's photo ID
create function pg_temp.deal(p_name text) returns void language plpgsql as $$
declare
  v_company bigint;
  v_contact bigint;
  v_deal bigint;
begin
  insert into public.companies (client_id, name) values (pg_temp.a(), p_name || ' Co') returning id into v_company;
  insert into public.contacts (client_id, first_name, email, company_id) values (pg_temp.a(), p_name, lower(p_name) || '@example.test', v_company) returning id into v_contact;
  insert into public.contacts (client_id, first_name, email, company_id, custom)
  values (pg_temp.a(), p_name || 'Owner', lower(p_name) || '2@example.test', v_company, '{"ownership_percent": 50}');
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, v_contact, p_name from public.pipeline_stages s returning id into v_deal;
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  values (pg_temp.a(), v_contact, v_deal, sha256(convert_to('kind-' || p_name, 'UTF8')), now() + interval '14 days', now());
  insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key)
  values (pg_temp.a(), pg_temp.link(p_name), 'document', 1, 'A photo ID for each owner', 'identity', 'owner_id');
end $$;
-- the client uploads a photo ID onto a request (a stored file, as link_document_complete leaves it)
create function pg_temp.upload(p_request bigint) returns void language sql as $$
  with d as (insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
             select l.client_id, l.contact_id, l.opportunity_id, 'identity', 'id-' || (select count(*) + 1 from public.vault_documents) || '.pdf', 'application/pdf', 100,
                    'stored', 'link', l.client_id || '/' || gen_random_uuid()
             from public.document_requests r join public.document_links l on l.id = r.link_id where r.id = p_request returning id)
  update public.document_requests r set status = 'received', vault_document_id = (select id from d), received_at = now() where r.id = p_request
$$;
create function pg_temp.req(p_deal text, p_title text) returns bigint language sql stable as $$
  select id from public.document_requests where link_id = pg_temp.link(p_deal) and title = p_title
$$;
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create temp table messages (name text primary key, id bigint);
grant select, insert on messages to authenticated, service_role;
-- the band's Remind of the photo ID item: the stip template (the band counts the lender's condition), the one key, with reminders
create function pg_temp.remind(p_name text, p_deal text, p_key text default 'owner_id') returns void language sql as $$
  insert into messages select p_name, public.client_message_approve(pg_temp.deal_id(p_deal), 'stip_requested', '{}', array[p_key], true)
$$;
create function pg_temp.items(p_name text) returns text language sql as $$
  select string_agg(i ->> 'item_key' || ':' || (i ->> 'status'), ',' order by n)
  from jsonb_array_elements(public.client_message_items(pg_temp.a(), (select id from messages where name = p_name)) -> 'items') with ordinality x (i, n)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

select pg_temp.deal(d) from unnest(array['CoOwner', 'Asked', 'Solo']) d;
delete from contacts where first_name = 'SoloOwner';
select pg_temp.upload(pg_temp.req(d, 'A photo ID for each owner')) from unnest(array['CoOwner', 'Asked', 'Solo']) d;
select pg_temp.as_s();
select public.document_request_review(pg_temp.req(d, 'A photo ID for each owner'), 'accepted', null) from unnest(array['CoOwner', 'Asked', 'Solo']) d;
reset role;
-- Task F2-J (ruling EN941) dropped F1-2i's trigger, which added this catalogue request on the acceptance; the case here is a catalogue
-- request of the key still open on the link, so it is put there as the trigger left it
insert into document_requests (client_id, link_id, kind, position, title, class, item_key)
  select pg_temp.a(), pg_temp.link(d), 'document', 2, 'Photo ID, owner 2 of 2', 'identity', 'owner_id' from unnest(array['CoOwner', 'Asked']) d;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '2 days', '{}' from opportunities o, lenders l;
insert into submission_stips (client_id, submission_id, title, item_key, status)
  select client_id, id, 'A photo ID, please', 'owner_id', 'requested' from submissions;
select pg_temp.as_s();
select public.stips_ask_client(array(select s.id from submission_stips s join submissions u on u.id = s.submission_id where u.opportunity_id = pg_temp.deal_id('Asked')),
                               now() + interval '14 days', now() + interval '3 days');
reset role;

-- ---------------------------------------------------------------- the review's case: CoOwner

select is((select string_agg(title || ':' || kind || ':' || status, ' | ' order by position) from document_requests where link_id = pg_temp.link('CoOwner')),
  'A photo ID for each owner:document:accepted | Photo ID, owner 2 of 2:document:needed',
  'CoOwner: the link asks for the second owner''s photo ID as a catalogue request; Harbor''s condition is not on it');
select is((select s.status from submission_stips s join submissions u on u.id = s.submission_id where u.opportunity_id = pg_temp.deal_id('CoOwner')),
  'requested', '... and Harbor''s photo ID condition is still Requested');
select pg_temp.as_s();
select lives_ok($$select pg_temp.remind('coowner', 'CoOwner')$$, 'CoOwner: Remind of the photo ID is approved, not refused with FN010');
reset role;
select is((select template || ':' || content_class || ':' || array_to_string(item_keys, ',') || ':' || (link_id = pg_temp.link('CoOwner'))::text
           from client_messages where id = (select id from messages where name = 'coowner')),
  'documents_missing:document:owner_id:true', '... as the documents email (the open request''s kind) on the link that asks it');
select is((select count(*)::int from client_messages where opportunity_id = pg_temp.deal_id('CoOwner') and template = 'documents_missing'), 4,
  '... with its three reminders');
set local role service_role;
select is(pg_temp.items('coowner'), 'owner_id:accepted,owner_id:needed', '... and the email asks for the second owner''s ID: 1 of 2 still missing');
reset role;

-- ---------------------------------------------------------------- what stays as it was

select pg_temp.as_s();
select lives_ok($$select pg_temp.remind('asked', 'Asked')$$, 'Asked: a key the link asks as a lender''s item is reminded');
reset role;
select is((select template from client_messages where id = (select id from messages where name = 'asked')), 'stip_requested',
  '... with the stip email, as before');

-- fix round 2 (M1): the switch is checked key by key. (a) Mixed keys while a lender's item still waits: Harbor's photo ID waits as a
-- lender's item and a catalogue voided check waits too. The stip email cannot carry the voided check, so it is refused with FN010, as
-- before F1-2j, and is never swapped for the documents email.
insert into document_requests (client_id, link_id, kind, position, title, class, item_key)
  select pg_temp.a(), pg_temp.link('Asked'), 'document', max(position) + 1, 'A voided business check', 'business_document', 'voided_check'
  from document_requests where link_id = pg_temp.link('Asked');
select pg_temp.as_s();
select throws_ok($$insert into messages select 'mixed', public.client_message_approve(pg_temp.deal_id('Asked'), 'stip_requested', '{}', '{owner_id,voided_check}', false)$$,
  'FN010', 'No open link of this deal asks for these items. Ask for them on the client''s link first.',
  'Asked, mixed keys: a lender''s item still waits, so the stip email is refused (FN010), never swapped for the documents email');
reset role;
-- (b) A lender's item already received, with a catalogue request of the key still waiting: Remind goes as the documents email
select pg_temp.upload((select id from document_requests where link_id = pg_temp.link('Asked') and stip_id is not null));
select pg_temp.as_s();
select lives_ok($$select pg_temp.remind('received', 'Asked')$$, 'Asked, Harbor''s photo ID received: Remind of the photo ID is approved');
reset role;
select is((select template from client_messages where id = (select id from messages where name = 'received')), 'documents_missing',
  '... as the documents email: the open request of the key is the catalogue''s "Photo ID, owner 2 of 2"');
set local role service_role;
select is(pg_temp.items('received'), 'owner_id:accepted,owner_id:needed,owner_id:received',
  '... listing the second owner''s ID as still missing and the lender''s copy as received');
reset role;
select pg_temp.as_s();
select throws_ok($$select pg_temp.remind('none', 'CoOwner', 'voided_check')$$, 'FN010',
  'No open link of this deal asks for these items. Ask for them on the client''s link first.',
  'a key no link of the deal asks is still refused with FN010');
select throws_ok($$select pg_temp.remind('solo', 'Solo')$$, 'FN010',
  'No open link of this deal asks for these items. Ask for them on the client''s link first.',
  'Solo: with nothing open on the link for the key, the lender''s Requested condition still needs asking (FN010), not "we already have everything"');
reset role;

select * from finish();
rollback;
