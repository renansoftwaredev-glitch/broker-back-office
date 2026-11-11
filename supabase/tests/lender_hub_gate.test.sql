begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(33);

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

-- The lender hub as the first gated module (plans plan Task 8, spec §9.4; preflight R1, R2; rulings PL1, PL2). Fixtures (superuser, no
-- user, so the row guard lets them in; rolled back at the end; clients back-dated so the settings audit sees them as existing).
-- Agency 1: M owner, D admin. A on Starter with no add-on, L on Starter plus the lender_hub add-on, K Trifecta's own account. One lender
-- each for A and L; A's names a contact of A as its manager (on delete set null). A has a deal, a sent submission with a stip asked of the
-- client, and the link request for it (PL2: the client's file marks the stip received through stip_request_received). PL1b: A and L each
-- have a deal already marked funded (a commission on file, its figures stored); K gets a lender and one too, near the end.
-- The private schema is closed to API roles, so a definer's write is shown as superuser with the actor's claims (`reset role`).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('55555555-5555-5555-5555-555555555555', 'admin')) v (u, r);
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.n, v.p, now() - interval '1 day'
  from agencies a cross join (values ('A', 'funding'), ('L', 'funding'), ('K', 'funding')) v (n, p);
insert into client_plans (client_id, plan_key, addons, internal)
  select id, case when name = 'K' then null else 'starter' end, case when name = 'L' then '{lender_hub}'::text[] else '{}' end, name = 'K'
  from clients;
insert into client_billing (client_id, monthly_fee_cents) select id, 12300 from clients where name = 'K';
insert into contacts (client_id, first_name) select id, v.f from clients, (values ('Manager'), ('Owner')) v (f) where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, (select id from contacts where first_name = 'Owner'), 'deal_a'
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id;
insert into lenders (client_id, name, class, manager_contact_id)
  select id, 'Lender ' || name, 'term', case when name = 'A' then (select c.id from contacts c where c.first_name = 'Manager') end
  from clients where name in ('A', 'L');
insert into lender_programs (client_id, lender_id, key, name) select client_id, id, 'program', 'Program' from lenders;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'submitted', now(), '{}'
  from opportunities o join lenders l on l.client_id = o.client_id;
insert into submission_stips (client_id, submission_id, title, status) select client_id, id, 'Lease copy', 'asked_of_client' from submissions;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select client_id, contact_id, id, sha256(convert_to('lender-hub-gate', 'UTF8')), now() + interval '14 days' from opportunities;
insert into document_requests (client_id, link_id, kind, position, title, class, stip_id)
  select l.client_id, l.id, 'stip', 1, 'Lease copy', 'business_document', (select id from submission_stips) from document_links l;
-- marked_deal(client, lender): a business funding deal at Closing whose figures Mark funded stored and whose commission is on file, so a
-- second deal_mark_funded with the same figures takes its already-marked path (the deal back to Funded; core rows only).
create function pg_temp.marked_deal(p_client bigint, p_lender bigint) returns bigint language plpgsql as $$
declare
  v_pipeline bigint;
  v_stage bigint;
  v_deal bigint;
begin
  insert into pipelines (client_id, key, name) values (p_client, 'business_funding', 'Business funding') returning id into v_pipeline;
  insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) values (p_client, v_pipeline, 'closing', 'Closing', 1, 'open')
    returning id into v_stage;
  insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) values (p_client, v_pipeline, 'funded', 'Funded', 2, 'won');
  insert into opportunities (client_id, pipeline_id, stage_id, name, custom)
    values (p_client, v_pipeline, v_stage, 'marked', '{"funded_on": "2026-10-01", "funded_amount": 5000000, "net_disbursed": 4850000}')
    returning id into v_deal;
  insert into commissions (client_id, opportunity_id, lender_id) values (p_client, v_deal, p_lender);
  return v_deal;
end $$;
select pg_temp.marked_deal(l.client_id, l.id) from lenders l;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'L') as l,
  (select id from clients where name = 'K') as k,
  (select id from opportunities where name = 'deal_a') as deal_a,
  (select l.id from lenders l join clients c on c.id = l.client_id where c.name = 'A') as lender_a,
  (select id from contacts where first_name = 'Manager') as manager_a,
  (select p.id from lender_programs p join clients c on c.id = p.client_id where c.name = 'A') as program_a,
  (select id from submission_stips) as stip_a,
  (select id from document_requests) as request_a,
  (select l.id from lenders l join clients c on c.id = l.client_id where c.name = 'L') as lender_l,
  (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'A' and o.name = 'marked') as marked_a,
  (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'L' and o.name = 'marked') as marked_l;
grant select on fx to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- owner M (MFA done): A has no lender hub, L has it
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select array_agg(client_id) from lenders), (select array[l] from fx), 'lender rows of a client without the lender hub are hidden');
select is((select count(*) from submissions) + (select count(*) from submission_stips), 0::bigint,
  'the submissions and stips of a client without the lender hub are hidden too');
-- the row guard is a BEFORE trigger, so it answers before the RLS check
select throws_ok($$insert into lenders (client_id, name, class) select a, 'X', 'term' from fx$$, 'PL001', null,
  'a direct write for a client without the lender hub is refused with PL001');
select lives_ok($$update lenders set name = 'Lender L2' where client_id = (select l from fx)$$, 'a write for a client with the lender hub still works');
select throws_ok($$select package_check((select deal_a from fx), (select lender_a from fx), 'Term loan')$$, 'PL001', null,
  'package_check refuses a client without the lender hub with PL001');
-- it reads the program past row-level security and writes only core rows (the tracker deal, its task), so the row guard never sees it
select throws_ok($$select program_mark_submitted((select program_a from fx))$$, 'PL001', null,
  'program_mark_submitted refuses a client without the lender hub with PL001');
select lives_ok($$delete from contacts where id = (select manager_a from fx)$$, 'deleting a contact a hidden lender names still works');
-- PL1b: lender_set_status returns without a write for the status a lender already has, and deal_mark_funded's already-marked path writes
-- only core rows, so the row guard never sees either; both check the lender hub after their access check
select throws_ok($$select lender_set_status((select lender_a from fx), 'prospect')$$, 'PL001', null,
  'lender_set_status refuses a client without the lender hub with PL001, even for the status the lender already has');
select throws_ok($$select lender_set_status((select lender_a from fx), 'paused')$$, 'PL001', null, '... and for a new status');
select throws_ok($$select deal_mark_funded((select marked_a from fx), (select lender_a from fx), '2026-10-01', 5000000, 4850000)$$, 'PL001', null,
  'deal_mark_funded refuses a client without the lender hub with PL001, even on a deal already marked funded');
select lives_ok($$select lender_set_status((select lender_l from fx), 'applying')$$, 'lender_set_status still works for a client with the add-on');
select is((select status from lenders where id = (select lender_l from fx)), 'applying', '... and the status changes');
select is((select deal_mark_funded(marked_l, lender_l, '2026-10-01', 5000000, 4850000) ->> 'commission' from fx), 'not_stated',
  'deal_mark_funded still works for a client with the add-on, on a deal already marked funded');

-- ---------------------------------------------------------------- superuser with M's claims (what a definer's write looks like)
reset role;
select is((select manager_contact_id from lenders where id = (select lender_a from fx)), null, '... and the hidden lender''s link to it is cleared');
select throws_ok($$update lenders set name = 'Y' where client_id = (select a from fx)$$, 'PL001', null,
  'a definer''s write for a client without the lender hub is refused with PL001');
-- PL2: the client's file for a stip arrives (a request marked received); stip_request_received then marks the stip received. That write is
-- caused by another write (pg_trigger_depth() > 1), so the row guard lets it through even with a user and no lender hub.
select lives_ok($$update document_requests set status = 'received', received_at = now() where id = (select request_a from fx)$$,
  'a received stip request passes through stip_request_received for a client without the lender hub (PL2)');
select is((select status from submission_stips where id = (select stip_a from fx)), 'received', '... and its hidden stip is marked received');

-- ---------------------------------------------------------------- admin D adds the lender hub to A; owner M reads again
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is((select client_plan_set(a, 'starter', '{lender_hub}', null, false) from fx), false, 'an admin adds the lender hub to A');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select count(*) from lenders), 2::bigint, 'adding the lender hub shows the rows again');
select is((select status from submission_stips), 'received', '... with the stip as the client''s file left it');

-- ---------------------------------------------------------------- client_plan_set never bills an own account (Task 6 carry)
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is((select client_plan_set(k, 'starter', '{}', null, true) from fx), false,
  'client_plan_set sets no fee for an own account, even when asked to follow the plan');
select is((select monthly_fee_cents from client_billing where client_id = (select k from fx)), 12300::bigint, '... and the own account''s fee is unchanged');
select is((select client_plan_set(l, 'growth', '{lender_hub}', null, true) from fx), true, 'a client that is not an own account still gets the plan fee');
select is((select monthly_fee_cents from client_billing where client_id = (select l from fx)), 99700::bigint, '... Growth''s launch price for one location');
reset role;

-- ---------------------------------------------------------------- PL1b: an own account keeps both (K gets a lender and a marked deal)
insert into lenders (client_id, name, class) select k, 'Lender K', 'term' from fx;
create temp table fk as select l.id as lender_k, pg_temp.marked_deal(l.client_id, l.id) as marked_k from lenders l where l.name = 'Lender K';
grant select on fk to authenticated;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select lender_set_status((select lender_k from fk), 'paused')$$, 'lender_set_status still works for an own account');
select is((select deal_mark_funded(marked_k, lender_k, '2026-10-01', 5000000, 4850000) ->> 'commission' from fk), 'not_stated',
  'deal_mark_funded still works for an own account, on a deal already marked funded');
reset role;

-- ---------------------------------------------------------------- catalog
select is((select count(*) from pg_policies where schemaname = 'public' and policyname like '%\_module' and permissive = 'RESTRICTIVE'), 11::bigint,
  'every lender-side table has its restrictive lender hub policy');
select is((select count(*) from pg_trigger where tgname = 'module_row_guard' and not tgisinternal), 11::bigint, 'every lender-side table has the row guard');
select is((select array_agg(tgrelid::regclass::text order by tgrelid::regclass::text) from pg_trigger where tgname = 'module_row_guard'),
  array['broker_profiles', 'commission_events', 'commissions', 'lender_agreements', 'lender_commission_rules', 'lender_criteria', 'lender_programs',
        'lenders', 'offers', 'submission_stips', 'submissions'],
  'the row guard sits on exactly the eleven lender-side tables');
select is((select array_agg(tablename::text order by tablename) from pg_policies where schemaname = 'public' and policyname like '%\_module'),
  array['broker_profiles', 'commission_events', 'commissions', 'lender_agreements', 'lender_commission_rules', 'lender_criteria', 'lender_programs',
        'lenders', 'offers', 'submission_stips', 'submissions'],
  'the restrictive policy sits on exactly the eleven lender-side tables');
select ok((select pg_get_functiondef('public.package_check(bigint, bigint, text, text)'::regprocedure) like '%require_module(v_client_id, ''lender_hub'')%'),
  'package_check checks the lender hub');
select ok((select pg_get_functiondef('public.program_mark_submitted(bigint)'::regprocedure) like '%require_module(v_client_id, ''lender_hub'')%'),
  'program_mark_submitted checks the lender hub');
select ok((select pg_get_functiondef('public.client_entitlements(bigint[])'::regprocedure) like '%offset 0%'),
  'client_entitlements computes client_setup once per listed client (offset 0 keeps the lateral subquery from being pulled up)');

select * from finish();
rollback;
