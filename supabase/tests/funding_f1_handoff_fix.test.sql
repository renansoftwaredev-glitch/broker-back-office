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

-- Task F1-2h fix round 2 (ruling EN751; task-f1-2h-rereview.md):
--  * R1: a shared request is handed on whatever its status: a request already received (or accepted) when its owning lender ended passes
--    to a sharer whose submission is live and whose condition is not cleared, so a later Please replace puts the card back on the
--    client's file, the email asks for it, and Remind works (Please replace sets the conditions it answered back to asked).
--  * R2: the condition that owns a shared request cannot be deleted while another live condition shares it: staff mark it cleared.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan: the lender hub); S = staff on A, with the vault grant.
-- Each deal is named for its case and has its link (token "own-<deal>"); Harbor and Bayview each have a sent submission on every deal.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into client_grants (client_id, user_id, kind) select id, '44444444-4444-4444-4444-444444444444', 'vault' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into contacts (client_id, first_name, email)
  select c.id, v.d, lower(v.d) || '@example.test' from clients c,
  (values ('Replace'), ('Accepted'), ('SharerCleared'), ('Remove')) v (d);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name from pipeline_stages s join contacts k on k.client_id = s.client_id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days', now() from opportunities o;
insert into lenders (client_id, name, class, status) select c.id, v.n, 'term', 'active' from clients c, (values ('Harbor'), ('Bayview')) v (n);
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '2 days', '{}' from opportunities o, lenders l
  where true;
-- each deal's two voided-check conditions, "<deal>:<lender>", Harbor's first
insert into submission_stips (client_id, submission_id, title, item_key, status, due_on)
  select u.client_id, u.id, o.name || ':' || l.name, 'voided_check', 'requested',
         null::date
  from submissions u join opportunities o on o.id = u.opportunity_id join lenders l on l.id = u.lender_id
  order by o.id, l.name desc;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.stip(p_title text) returns bigint language sql stable as $$ select id from public.submission_stips where title = p_title $$;
create function pg_temp.view(p_deal text) returns jsonb language sql stable as $$
  select public.link_portal_view(pg_temp.a(), sha256(convert_to('own-' || p_deal, 'UTF8')))
$$;
-- the portal's cards: "<item key>:<lender>:<due>"
create function pg_temp.cards(p_deal text) returns text language sql stable as $$
  select string_agg((i ->> 'item_key') || ':' || coalesce(i ->> 'lender', '-') || ':' || coalesce(i ->> 'due_on', '-'), ',' order by n)
  from jsonb_array_elements(pg_temp.view(p_deal) -> 'items') with ordinality x (i, n)
$$;
create function pg_temp.status(p_title text) returns text language sql stable as $$ select status from public.submission_stips where title = p_title $$;
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.ask(p_deal text) returns void language sql as $$
  select public.stips_ask_client(array[pg_temp.stip(p_deal || ':Harbor'), pg_temp.stip(p_deal || ':Bayview')], now() + interval '14 days', now() + interval '3 days')
$$;
create temp table ids (name text primary key, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.items(p_name text) returns text language sql as $$
  select string_agg(i ->> 'item_key' || ':' || (i ->> 'status'), ',' order by n)
  from jsonb_array_elements(public.client_message_items(pg_temp.a(), (select id from ids where name = p_name)) -> 'items') with ordinality x (i, n)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;
-- the lender is named on the portal only once the client authorized it (C442's view rule): authorize both, for every contact
insert into authorization_texts (client_id, kind, title, body, body_sha256)
  select id, 'data_sharing', 'Share my application', 'Body.', sha256('Body.'::bytea) from clients;
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select k.client_id, k.id, 'data_sharing', t.id, t.body_sha256, 'granted', jsonb_build_object('lender_ids', (select jsonb_agg(l.id) from lenders l)), now() - interval '1 day'
  from contacts k, authorization_texts t;

-- the deal's one voided-check request: its id, and its owner's title with its status
create function pg_temp.request(p_deal text) returns bigint language sql stable as $$
  select r.id from document_requests r join document_links l on l.id = r.link_id where l.opportunity_id = pg_temp.deal(p_deal) and r.item_key = 'voided_check'
$$;
create function pg_temp.owner(p_deal text) returns text language sql stable as $$
  select s.title || ':' || r.status from document_requests r join submission_stips s on s.id = r.stip_id where r.id = pg_temp.request(p_deal)
$$;
-- the client uploads a voided check onto the request (a stored file, as link_document_complete leaves it)
create function pg_temp.upload(p_deal text) returns void language sql as $$
  with d as (insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
             select o.client_id, o.contact_id, o.id, 'business_document', 'voided-check-' || (select count(*) + 1 from public.vault_documents) || '.pdf', 'application/pdf', 100,
                    'stored', 'link', o.client_id || '/' || gen_random_uuid()
             from public.opportunities o where o.name = p_deal returning id)
  update public.document_requests r set status = 'received', vault_document_id = (select id from d), received_at = now() where r.id = pg_temp.request(p_deal)
$$;
create function pg_temp.decline(p_deal text, p_lender text) returns void language sql as $$
  update public.submissions u set status = 'declined', decline_code = 'credit', decided_at = now() from public.lenders l
  where l.id = u.lender_id and l.name = p_lender and u.opportunity_id = pg_temp.deal(p_deal)
$$;

select pg_temp.as_s();
select pg_temp.ask(v.d) from (values ('Replace'), ('Accepted'), ('SharerCleared'), ('Remove')) v (d);
reset role;

-- ---------------------------------------------------------------- R1: upload, the owning lender declines, Please replace

select pg_temp.upload('Replace');
select is(array[pg_temp.status('Replace:Harbor'), pg_temp.status('Replace:Bayview')], array['received', 'received'], 'Dana uploads one voided check: both conditions received');
select pg_temp.decline('Replace', 'Harbor');
select is(pg_temp.owner('Replace'), 'Replace:Bayview:received', 'Harbor declines: the received request passes to Bayview''s condition, which is still live');
select pg_temp.as_s();
select lives_ok(format('select public.document_request_review(%s, ''replace'', ''The check is cut off'')', pg_temp.request('Replace')),
  'staff review the file for Bayview and ask for a new one');
reset role;
select is(pg_temp.cards('Replace'), 'voided_check:Bayview:-', 'the card is back on the client''s file, Bayview''s');
select is(pg_temp.status('Replace:Bayview'), 'asked_of_client', 'Please replace sets Bayview''s condition back to asked: the client owes a new file');
select pg_temp.as_s();
select lives_ok($$insert into ids select 'replace', public.client_message_approve(pg_temp.deal('Replace'), 'stip_requested', '{}', '{voided_check}', true)$$,
  'Remind works');
reset role;
set local role service_role;
select is(pg_temp.items('replace'), 'voided_check:replace', 'the email asks for it again');
reset role;
select pg_temp.upload('Replace');
select is(pg_temp.status('Replace:Bayview'), 'received', 'the new upload marks Bayview''s condition received');

-- Accepted: staff accept the file, then Harbor declines: the accepted request passes to Bayview too
select pg_temp.upload('Accepted');
select pg_temp.as_s();
select lives_ok(format('select public.document_request_review(%s, ''accepted'', null)', pg_temp.request('Accepted')), 'Accepted: staff accept the file');
reset role;
select pg_temp.decline('Accepted', 'Harbor');
select is(pg_temp.owner('Accepted'), 'Accepted:Bayview:accepted', 'Harbor declines: the accepted request passes to Bayview''s condition');

-- SharerCleared: the sharer is cleared before the owner ends: no live condition takes the request
select pg_temp.upload('SharerCleared');
select pg_temp.as_s();
update submission_stips set status = 'cleared' where id = pg_temp.stip('SharerCleared:Bayview');
reset role;
select pg_temp.decline('SharerCleared', 'Harbor');
select is(pg_temp.owner('SharerCleared'), 'SharerCleared:Harbor:received', 'a cleared sharer never takes the request: it stays Harbor''s');

-- ---------------------------------------------------------------- R2: the owning condition cannot be deleted while another live one shares it

select pg_temp.as_s();
select throws_ok(format('delete from submission_stips where id = %L', pg_temp.stip('Remove:Harbor')), '22023',
  'Another lender is waiting for this item. Mark it cleared instead.', 'staff cannot remove Harbor''s condition while Bayview''s shares its request');
update submission_stips set status = 'cleared' where id = pg_temp.stip('Remove:Bayview');
select lives_ok(format('delete from submission_stips where id = %L', pg_temp.stip('Remove:Harbor')),
  'once Bayview''s is cleared, Harbor''s (entered by mistake, nothing sent) can be removed');
reset role;
select is(pg_temp.request('Remove'), null::bigint, '... and its request goes with it');

select * from finish();
rollback;
