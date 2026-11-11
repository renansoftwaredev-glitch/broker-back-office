begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(16);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2h, C474 (ruling EN747; task-f1-10-rereview.md N1; funding spec §14.2: one upload satisfies an item for every lender that asked
-- for it): within a link, one item key is one thing to give. When two lenders' open conditions share a key, the second shares the first's
-- open request on the link (no second request, so the portal shows one card and the email counts the item once); an upload (received) or a
-- staff acceptance of that request marks every open condition of the key on the deal received, so reminders stop. A title-only condition
-- ('other') never shares: each has its own words. stips_ask_client keeps its shape.
-- Fixtures (superuser; rolled back at the end): client A (funding, an internal plan: the lender hub); S = staff on A. Each deal is named
-- for its case; Harbor and Bayview each have a sent submission on every deal.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key, timezone) select id, 'A', 'funding', 'America/Chicago' from agencies;
insert into client_plans (client_id, internal) select id, true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into contacts (client_id, first_name, email)
  select c.id, v.d, lower(v.d) || '@example.test' from clients c, (values ('Two'), ('Accept'), ('Dead'), ('Ends')) v (d);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name from pipeline_stages s join contacts k on k.client_id = s.client_id;
insert into lenders (client_id, name, class, status) select c.id, v.n, 'term', 'active' from clients c, (values ('Harbor'), ('Bayview')) v (n);
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'stips_requested', now() - interval '2 days', '{}' from opportunities o, lenders l;
-- each deal's conditions: "<deal>:<lender>:<what>", keyed as given (null: a title-only condition; a condition never holds 'other')
insert into submission_stips (client_id, submission_id, title, item_key, status)
  select u.client_id, u.id, o.name || ':' || l.name || ':' || v.t, v.k, 'requested'
  from submissions u join opportunities o on o.id = u.opportunity_id join lenders l on l.id = u.lender_id
  join (values ('Harbor', 'check', 'voided_check'), ('Bayview', 'check', 'voided_check'), ('Harbor', 'landlord', 'landlord_letter'),
               ('Harbor', 'dip', null), ('Bayview', 'march', null)) v (l, t, k) on v.l = l.name;

create function pg_temp.a() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.stip(p_title text) returns bigint language sql stable as $$ select id from public.submission_stips where title = p_title $$;
create function pg_temp.stips(p_deal text, p_whats text[]) returns bigint[] language sql stable as $$
  select array_agg(s.id order by array_position(p_whats, split_part(s.title, ':', 2) || ':' || split_part(s.title, ':', 3)))
  from public.submission_stips s where split_part(s.title, ':', 1) = p_deal and split_part(s.title, ':', 2) || ':' || split_part(s.title, ':', 3) = any (p_whats)
$$;
-- the deal's open link's requests, in order: "<key>:<status>"
create function pg_temp.requests(p_deal text) returns text language sql stable as $$
  select string_agg(r.item_key || ':' || r.status, ',' order by r.position)
  from public.document_requests r join public.document_links l on l.id = r.link_id
  where l.opportunity_id = pg_temp.deal(p_deal) and l.revoked_at is null
$$;
-- the deal's conditions: "<lender>:<what>:<status>", by lender and what
create function pg_temp.conditions(p_deal text) returns text language sql stable as $$
  select string_agg(split_part(s.title, ':', 2) || ':' || split_part(s.title, ':', 3) || ':' || s.status, ',' order by split_part(s.title, ':', 2), split_part(s.title, ':', 3))
  from public.submission_stips s where split_part(s.title, ':', 1) = p_deal
$$;
create function pg_temp.as_s() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'session_id', '44444444-4444-4444-4444-444444444444', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create temp table ids (name text primary key, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.items(p_name text) returns text language sql as $$
  select string_agg(i ->> 'item_key' || ':' || (i ->> 'status'), ',' order by n)
  from jsonb_array_elements(public.client_message_items(pg_temp.a(), (select id from ids where name = p_name)) -> 'items') with ordinality x (i, n)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- Two: one press, two lenders ask for a voided check

select pg_temp.as_s();
select ok(public.stips_ask_client(pg_temp.stips('Two', array['Harbor:check', 'Bayview:check', 'Harbor:landlord', 'Harbor:dip', 'Bayview:march']),
                                  now() + interval '14 days', now() + interval '3 days') is not null, 'one press asks all five conditions on a new link');
select is(pg_temp.requests('Two'), 'voided_check:needed,landlord_letter:needed,other:needed,other:needed',
  'the link asks the voided check once: Bayview''s condition shares Harbor''s request; each title-only condition keeps its own');
select is(pg_temp.conditions('Two'), 'Bayview:check:asked_of_client,Bayview:march:asked_of_client,Harbor:check:asked_of_client,Harbor:dip:asked_of_client,Harbor:landlord:asked_of_client',
  'every condition is asked of the client');
insert into ids select 'two', public.client_message_approve(pg_temp.deal('Two'), 'stip_requested', '{}', '{voided_check,landlord_letter,other}', true);
select throws_ok(format('select public.stip_ask_client(%s, now() + interval ''14 days'', now() + interval ''3 days'')', pg_temp.stip('Two:Bayview:check')),
  '22023', 'This condition was already asked of the client.', 'the condition sharing the request is already asked: no second press for it');
reset role;
set local role service_role;
select is(pg_temp.items('two'), 'voided_check:needed,landlord_letter:needed,other:needed,other:needed', 'the email lists and counts the voided check once: 4 items for 4 things to give');
reset role;
update document_requests r set status = 'received' from document_links l
where l.id = r.link_id and l.opportunity_id = pg_temp.deal('Two') and r.item_key = 'voided_check'; -- the client uploads one voided check
select is(pg_temp.conditions('Two'), 'Bayview:check:received,Bayview:march:asked_of_client,Harbor:check:received,Harbor:dip:asked_of_client,Harbor:landlord:asked_of_client',
  'one upload marks both lenders'' voided-check conditions received');
set local role service_role;
select is(pg_temp.items('two'), 'voided_check:received,landlord_letter:needed,other:needed,other:needed', 'the reminders count 3 items left, not 4');
reset role;

-- ---------------------------------------------------------------- Accept: staff accept the request straight away

select pg_temp.as_s();
select ok(public.stips_ask_client(pg_temp.stips('Accept', array['Harbor:check', 'Bayview:check']), now() + interval '14 days', now() + interval '3 days') is not null,
  'Accept: two lenders'' voided checks asked in one press');
reset role;
select is(pg_temp.requests('Accept'), 'voided_check:needed', 'Accept: one request');
update document_requests r set status = 'accepted' from document_links l
where l.id = r.link_id and l.opportunity_id = pg_temp.deal('Accept') and r.item_key = 'voided_check';
select is(pg_temp.conditions('Accept'), 'Bayview:check:received,Bayview:march:requested,Harbor:check:received,Harbor:dip:requested,Harbor:landlord:requested',
  'a staff acceptance marks both conditions received too; conditions never asked are left alone');

-- ---------------------------------------------------------------- Dead: the first ask's link was turned off before anything was sent

select pg_temp.as_s();
select ok(public.stip_ask_client(pg_temp.stip('Dead:Harbor:check'), now() + interval '14 days', now() + interval '3 days') is not null, 'Dead: Harbor''s check on a new link');
reset role;
update document_links set revoked_at = now() where opportunity_id = pg_temp.deal('Dead');
select pg_temp.as_s();
select ok(public.stips_ask_client(pg_temp.stips('Dead', array['Bayview:check', 'Harbor:check']), now() + interval '14 days', now() + interval '3 days') is not null,
  'Dead: Bayview''s check and Harbor''s again (nothing was sent on the dead link) on a new link');
reset role;
select is(pg_temp.requests('Dead'), 'voided_check:needed', 'Dead: the new link asks the voided check once');

-- ---------------------------------------------------------------- Ends: the first lender declines while the second still waits

select pg_temp.as_s();
select ok(public.stips_ask_client(pg_temp.stips('Ends', array['Harbor:check', 'Bayview:check']), now() + interval '14 days', now() + interval '3 days') is not null,
  'Ends: two lenders'' voided checks on one request');
reset role;
update submissions u set status = 'declined', decline_code = 'credit', decided_at = now() from lenders l
where l.id = u.lender_id and l.name = 'Harbor' and u.opportunity_id = pg_temp.deal('Ends');
select pg_temp.as_s();
-- F1-2h fix round 1 (EN749, I1): the request passes to Bayview's condition, which still waits, so Bayview's is asked, not asked again
select throws_ok(format('select public.stip_ask_client(%s, now() + interval ''14 days'', now() + interval ''3 days'')', pg_temp.stip('Ends:Bayview:check')),
  '22023', 'This condition was already asked of the client.', 'Ends: Harbor declined; its request passed to Bayview''s condition, which is still asked');
reset role;
select is((select count(*) from document_requests r join document_links l on l.id = r.link_id
           where l.opportunity_id = pg_temp.deal('Ends') and r.item_key = 'voided_check' and private.funding_stip_asked(r.client_id, r.stip_id)),
  1::bigint, 'Ends: the link still asks the voided check once, now as Bayview''s request');

select * from finish();
rollback;
