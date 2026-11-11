begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(56);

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

-- Fixtures (superuser; rolled back at the end). Agency 1 has client A (deals da, da2), agency 2 has client C (deal dc).
-- M  = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A (so its refusals test the role)
-- M2 = owner of agency 2   O = outsider, member of no agency
-- Plans and prices for both agencies; proposal pa for deal da (created by M) with version 1.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name) select id, case name when 'agency-1' then 'A' else 'C' end from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, name)
  select p.client_id, p.id, s.id, v.n
  from pipelines p
  join pipeline_stages s on s.pipeline_id = p.id
  join clients c on c.id = p.client_id
  join (values ('A', 'da'), ('A', 'da2'), ('C', 'dc')) v (cn, n) on v.cn = c.name;
insert into agency_offer (agency_id, annual_discount_bp) select id, 1667 from agencies;
insert into proposals (client_id, opportunity_id, created_by)
  select client_id, id, '11111111-1111-1111-1111-111111111111' from opportunities where name = 'da';
insert into proposal_versions (proposal_id, client_id, version, content, valid_until)
  select id, client_id, 1, '{"v":1}', current_date from proposals;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from opportunities where name = 'da') as da,
  (select id from opportunities where name = 'da2') as da2,
  (select id from opportunities where name = 'dc') as dc,
  (select id from proposals) as pa,
  (select id from agencies where name = 'agency-1') as agency1,
  (select id from agencies where name = 'agency-2') as agency2;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from agency_offer), 1::bigint, 'an owner reads their agency''s plans and prices only');
select isnt_empty($$update agency_offer set annual_discount_bp = 1000, updated_by = '11111111-1111-1111-1111-111111111111' returning agency_id$$, 'an owner changes plans and prices');
select throws_ok($$update agency_offer set updated_by = '55555555-5555-5555-5555-555555555555'$$, '42501', null, 'updated_by is the session user');
select throws_ok($$insert into agency_offer (agency_id, updated_by) select agency1, '11111111-1111-1111-1111-111111111111' from fx$$, '23505', null, 'an owner''s insert passes the policy (the row exists, so the key refuses it)');
select throws_ok($$insert into agency_offer (agency_id, updated_by) select agency1, '55555555-5555-5555-5555-555555555555' from fx$$, '42501', null, 'an insert''s updated_by is the session user');
select is((select count(*) from proposals), 1::bigint, 'an owner reads the proposals of their clients');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da, '11111111-1111-1111-1111-111111111111' from fx$$, '23505', null, 'one proposal per deal');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da2, '55555555-5555-5555-5555-555555555555' from fx$$, '42501', null, 'created_by is the session user');
select throws_ok($$update proposal_versions set content = '{"v": 2}'$$, '42501', null, 'a sent version never changes');
select throws_ok($$delete from proposal_versions$$, '42501', null, 'no one deletes a version');
select throws_ok($$delete from proposals$$, '42501', null, 'no one deletes a proposal through the API');
select throws_ok($$delete from agency_offer$$, '42501', null, 'no one deletes plans and prices through the API');
select throws_ok($$update agency_offer set annual_discount_bp = 5001, updated_by = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'the annual discount is at most 50%');
select throws_ok($$update agency_offer set faq = '{}', updated_by = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'the approved answers are a list');
select lives_ok($$update proposals set link_token_hash = '\x00'$$, 'an owner''s write of a link hash ... (EN154)');
select is((select octet_length(link_token_hash) from proposals), 32, '... stores a 32-byte hash nobody holds instead');
-- the plans, guarantee and terms are capped at 100,000 bytes each
select throws_ok($$update agency_offer set plans = jsonb_build_object('x', repeat('x', 100000)), updated_by = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'plans stop at 100,000 bytes');
select throws_ok($$update agency_offer set guarantee = jsonb_build_object('x', repeat('x', 100000)), updated_by = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'the guarantee stops at 100,000 bytes');
select throws_ok($$update agency_offer set terms = jsonb_build_object('x', repeat('x', 100000)), updated_by = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'terms stop at 100,000 bytes');
-- a deal with a sent proposal cannot be hard-deleted (ruling PG10)
select throws_ok($$delete from opportunities where id = (select da from fx)$$, 'PR004', 'This deal has a sent proposal and cannot be deleted', 'an owner cannot delete a deal with a sent proposal');
-- a proposal stays on its client and deal; created_by never changes, except to null (the auth.users set-null cascade)
select throws_ok($$update proposals set client_id = (select c from fx)$$, 'PR005', null, 'a proposal never moves to another client');
select throws_ok($$update proposals set opportunity_id = (select da2 from fx)$$, 'PR005', null, 'a proposal never moves to another deal');
select throws_ok($$update proposals set created_by = '55555555-5555-5555-5555-555555555555'$$, 'PR005', null, 'created_by never changes');
select isnt_empty($$update proposals set created_by = null returning id$$, 'created_by may become null');
select throws_ok($$update proposals set created_by = '11111111-1111-1111-1111-111111111111'$$, 'PR005', null, 'a null created_by cannot be claimed again');

-- ---------------------------------------------------------------- admin D (MFA done)
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from agency_offer), 1::bigint, 'an admin reads plans and prices');
select is((select count(*) from proposals) + (select count(*) from proposal_versions), 2::bigint, 'an admin reads proposals and versions');
select is_empty($$update agency_offer set annual_discount_bp = 0, updated_by = '55555555-5555-5555-5555-555555555555' returning agency_id$$, 'an admin cannot change plans and prices');
select throws_ok($$insert into agency_offer (agency_id, updated_by) select agency1, '55555555-5555-5555-5555-555555555555' from fx$$, '42501', null, 'an admin cannot add plans and prices');
select isnt_empty($$update proposals set draft = '{"note": "x"}' returning id$$, 'an admin edits a proposal draft');
select lives_ok($$insert into proposal_versions (proposal_id, client_id, version, content, valid_until, sent_by) select pa, a, 2, '{"v":1}', current_date, '55555555-5555-5555-5555-555555555555' from fx$$, 'an admin adds a version');
select throws_ok($$insert into proposal_versions (proposal_id, client_id, version, content, valid_until, sent_by) select pa, a, 3, '{"v":1}', current_date, '11111111-1111-1111-1111-111111111111' from fx$$, '42501', null, 'sent_by is the session user');

-- ---------------------------------------------------------------- staff S (MFA done)
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from agency_offer) + (select count(*) from proposals) + (select count(*) from proposal_versions), 0::bigint, 'staff reads no price, proposal or version');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da2, '44444444-4444-4444-4444-444444444444' from fx$$, '42501', null, 'staff cannot create a proposal');
select is_empty($$update proposals set draft = '{"note": "staff"}' returning id$$, 'staff cannot edit a proposal');
select throws_ok($$delete from opportunities where id = (select da from fx)$$, 'PR004', 'This deal has a sent proposal and cannot be deleted', 'staff cannot delete a deal with a sent proposal');

-- ---------------------------------------------------------------- owner M2 of the other agency
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;

select is((select array_agg(agency_id) from agency_offer), array[(select agency2 from fx)], 'another agency sees only its own plans and prices');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da2, '22222222-2222-2222-2222-222222222222' from fx$$, '42501', null, 'another agency cannot add a proposal to our deal');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select c, da2, '22222222-2222-2222-2222-222222222222' from fx$$, '23503', null, 'a proposal''s deal must belong to its client');

-- ---------------------------------------------------------------- owner M again: a deal with only a draft proposal can be deleted
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select lives_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da2, '11111111-1111-1111-1111-111111111111' from fx$$, 'an owner adds a draft proposal');
select isnt_empty($$delete from opportunities where id = (select da2 from fx) returning id$$, 'a deal with only a draft proposal can be deleted');
select is((select count(*) from proposals where opportunity_id = (select da2 from fx)), 0::bigint, 'deleting that deal deleted its draft proposal');

-- ---------------------------------------------------------------- owner M without MFA, then outsider O
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;

select is((select count(*) from proposals) + (select count(*) from agency_offer), 0::bigint, 'an owner without MFA reads nothing');
select is((select count(*) from proposal_versions), 0::bigint, 'an owner without MFA reads no version');
select is_empty($$update proposals set draft = '{"note": "mfa"}' returning id$$, 'an owner without MFA cannot edit a proposal');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da, '11111111-1111-1111-1111-111111111111' from fx$$, '42501', null, 'an owner without MFA cannot create a proposal');
select throws_ok($$insert into proposal_versions (proposal_id, client_id, version, content, valid_until, sent_by) select pa, a, 3, '{"v":1}', current_date, '11111111-1111-1111-1111-111111111111' from fx$$, '42501', null, 'an owner without MFA cannot add a version');

reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from proposals) + (select count(*) from agency_offer), 0::bigint, 'an outsider reads nothing');

-- ---------------------------------------------------------------- superuser
reset role;

select throws_ok($$delete from opportunities where id = (select da from fx)$$, 'PR004', 'This deal has a sent proposal and cannot be deleted', 'no role deletes a deal with a sent proposal');
select is((select draft from proposals where id = (select pa from fx)), '{"note": "x"}'::jsonb, 'staff''s refused edit changed nothing');

-- deleting a contact unlinks the deal and leaves its proposal and versions in place
insert into contacts (client_id, first_name) select a, 'x' from fx;
update opportunities set contact_id = (select id from contacts where first_name = 'x') where id = (select da from fx);
delete from contacts where first_name = 'x';
select is(
  array[(select count(*) from proposals where id = (select pa from fx)), (select count(*) from proposal_versions where proposal_id = (select pa from fx))],
  array[1, 2]::bigint[], 'deleting the contact leaves the proposal and its versions in place');

-- deleting a client deletes its deals, proposals and versions, even a deal with a sent proposal
insert into proposals (client_id, opportunity_id) select c, dc from fx;
insert into proposal_versions (proposal_id, client_id, version, content, valid_until)
  select id, client_id, 1, '{"v":1}', current_date from proposals where client_id = (select c from fx);
delete from clients where id = (select c from fx);
select is(
  array[(select count(*) from opportunities where client_id = (select c from fx)), (select count(*) from proposals where client_id = (select c from fx)),
        (select count(*) from proposal_versions where client_id = (select c from fx))],
  array[0, 0, 0]::bigint[], 'deleting a client deletes its deals, proposals and versions');

-- so does deleting an agency (the delete is a string, because the file's guard test counts bare deletes of agencies)
select lives_ok($$delete from agencies where id = (select agency1 from fx)$$, 'deleting an agency works with sent proposals under it');
select is(
  (select count(*) from proposals) + (select count(*) from proposal_versions) + (select count(*) from agency_offer where agency_id = (select agency1 from fx)),
  0::bigint, 'deleting an agency deletes its plans and prices, proposals and versions');

select is((select array[has_function_privilege('anon', 'private.agency_ids_with_role(text[])', 'execute'), has_function_privilege('authenticated', 'private.agency_ids_with_role(text[])', 'execute')]), array[false, true], 'agency_ids_with_role is executable by authenticated only');
select is(
  (select array_agg(p.proname::text || ':' || p.prosecdef::text || ':' || (p.proconfig @> array['search_path=""'])::text
                    || ':' || has_function_privilege('anon', p.oid, 'execute')::text || ':' || has_function_privilege('authenticated', p.oid, 'execute')::text
                    order by p.proname)
   from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname in ('freeze_proposal_columns', 'guard_deal_delete')),
  array['freeze_proposal_columns:false:true:false:false', 'guard_deal_delete:true:true:false:false'],
  'the proposal trigger functions have an empty search_path and no API role can execute them');

select * from finish();
rollback;
