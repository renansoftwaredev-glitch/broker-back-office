begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(267);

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

-- Submissions, stips, offers and package_check (Funding Task 23; carries FR36: no registration problem, FR45: problem 0 is the lender).
-- Fixtures (superuser; rolled back at the end). Agency 1 has client A (funding, Chicago time, back-dated a day); agency 2 has client C.
-- A's contact ca has three deals in a Business funding pipeline: deal (CA, at Matching), deal_mo (MO, at Matching) and deal_sba (CA, an
-- SBA deal, already at Decisions in). A's lenders: L1 "Example Capital (Demo)" (term, active, an active agreement, soft pulls stated for
-- Term loan, Business credit card and SBA), L2 "Sample Funding (Demo)" (term, active, no agreement), L3 "Third Lender (Demo)" (card
-- issuer, prospect). C has lender LC with an agreement and a deal. A has published texts for the four kinds the check reads, a link on
-- deal with one document request, and two stored files on deal: a lender disclosure and a bank statement. State rules of agency 1 (the
-- migration seeds none, FC43): CA covers commercial loans and lines of credit up to $500,000 inclusive; MO requires broker registration
-- for commercial loans and no registration is on file. Every authorization is written here as the superuser (no API role writes one)
-- and rolls back with the file (FR22).
-- M = owner of agency 1   S = staff (assigned to A)   M2 = owner of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.n, 'funding', 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind
  from pipelines p, (values ('matching', 1, 'open'), ('submitted', 2, 'open'), ('decisions_in', 3, 'open'), ('funded', 4, 'won')) v (k, pos, kind);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select p.client_id, p.id, s.id, c.id, v.n, v.custom::jsonb
  from (values ('A', 'deal', 'matching', '{"state": "CA", "product": "Term loan", "positions": 0}'),
               ('A', 'deal_mo', 'matching', '{"state": "MO", "product": "Term loan"}'),
               ('A', 'deal_sba', 'decisions_in', '{"state": "CA", "product": "SBA", "sba_deal": true}'),
               ('A', 'deal_nostate', 'matching', '{"product": "Term loan"}'),
               ('A', 'deal_pkg', 'matching', '{"state": "CA", "product": "Term loan"}'),
               ('C', 'deal_c', 'matching', '{"state": "CA"}')) v (cn, n, stage, custom)
  join clients cl on cl.name = v.cn
  join pipelines p on p.client_id = cl.id
  join pipeline_stages s on s.pipeline_id = p.id and s.key = v.stage
  join contacts c on c.client_id = cl.id;
insert into lenders (client_id, name, class, status)
  select cl.id, v.n, v.class, v.status
  from clients cl
  join (values ('A', 'Example Capital (Demo)', 'term', 'active'), ('A', 'Sample Funding (Demo)', 'term', 'active'),
               ('A', 'Third Lender (Demo)', 'card_issuer', 'prospect'), ('C', 'Lender C (Demo)', 'term', 'active')) v (cn, n, class, status)
    on v.cn = cl.name;
insert into lender_agreements (client_id, lender_id) select client_id, id from lenders where name in ('Example Capital (Demo)', 'Lender C (Demo)');
insert into lender_criteria (client_id, lender_id, product, pull_type, sources)
  select client_id, id, p, 'soft', '{"pull_type": {"source": "Demo data, not a real lender", "verified_on": "2026-10-01"}}'
  from lenders, unnest(array['Term loan', 'Business credit card', 'SBA']) p
  where name = 'Example Capital (Demo)';
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select cl.id, k, 'Text', 'Text of ' || k, sha256(convert_to('Text of ' || k, 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients cl, unnest(array['data_sharing', 'credit_pull', 'application', 'fee_terms']) k
  where cl.name = 'A';
insert into state_rules (agency_id, state, law, products, max_amount_cents, max_inclusive, broker_registration, source_url, last_verified_on)
  select a.id, v.st, v.law, v.products::text[], v.cap, v.incl, v.reg, 'https://example.com/demo-rule', '2026-10-01'
  from agencies a,
       (values ('CA', 'Demo CA rule', '{commercial_loan,open_end}', 50000000::bigint, true, false),
               ('MO', 'Demo MO rule', '{commercial_loan}', null::bigint, null::boolean, true)) v (st, law, products, cap, incl, reg)
  where a.name = 'agency-1';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select client_id, contact_id, id, sha256(convert_to('submissions-' || id, 'UTF8')), now() + interval '14 days' from opportunities where name = 'deal';
insert into document_requests (client_id, link_id, kind, position, title, class)
  select client_id, id, 'document', 1, 'Bank statements', 'bank_statement' from document_links;
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, v.class, v.f, 'application/pdf', 1, 'stored', 'staff', '2026-10-01', o.client_id || '/' || gen_random_uuid()
  from opportunities o
  join (values ('deal', 'lender_disclosure', 'lender-disclosure-1.pdf'), ('deal', 'bank_statement', 'bank-statement-1.pdf'),
               ('deal_mo', 'lender_disclosure', 'lender-disclosure-1.pdf'), ('deal_c', 'bank_statement', 'bank-statement-1.pdf')) v (deal, class, f)
    on v.deal = o.name;
-- a lender disclosure on deal whose upload never finished
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select o.client_id, o.id, 'lender_disclosure', 'lender-disclosure-2.pdf', 'application/pdf', 1, 'pending', 'staff', o.client_id || '/' || gen_random_uuid()
  from opportunities o where o.name = 'deal';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'cA') as ca,
  (select id from opportunities where name = 'deal') as deal,
  (select id from opportunities where name = 'deal_mo') as deal_mo,
  (select id from opportunities where name = 'deal_sba') as deal_sba,
  (select id from opportunities where name = 'deal_c') as deal_c,
  (select id from opportunities where name = 'deal_nostate') as deal_nostate,
  (select id from opportunities where name = 'deal_pkg') as deal_pkg,
  (select id from lenders where name = 'Example Capital (Demo)') as l1,
  (select id from lenders where name = 'Sample Funding (Demo)') as l2,
  (select id from lenders where name = 'Third Lender (Demo)') as l3,
  (select id from lenders where name = 'Lender C (Demo)') as lc,
  (select a.id from lender_agreements a join lenders l on l.id = a.lender_id where l.name = 'Example Capital (Demo)') as agr,
  (select id from document_links) as link,
  (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id
   where o.name = 'deal' and d.class = 'lender_disclosure' and d.status = 'stored') as disclosure,
  (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id
   where o.name = 'deal' and d.class = 'lender_disclosure' and d.status = 'pending') as disclosure_pending,
  (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id where o.name = 'deal_mo' and d.class = 'lender_disclosure') as disclosure_mo,
  (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id where o.name = 'deal' and d.class = 'bank_statement') as statement,
  (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id where o.name = 'deal_c') as doc_c,
  (select s.id from pipeline_stages s join clients cl on cl.id = s.client_id where cl.name = 'A' and s.key = 'submitted') as submitted_stage,
  (select s.id from pipeline_stages s join clients cl on cl.id = s.client_id where cl.name = 'A' and s.key = 'decisions_in') as decisions_stage,
  -- FC2: computed here, as the superuser (authenticated has no usage on private): 3 business days after today in Chicago, 17:00 there
  (private.add_business_days((now() at time zone 'America/Chicago')::date, 3) + time '17:00') at time zone 'America/Chicago' as due3;
grant select on fx to authenticated;

-- the grants made below, by name (superuser)
create temp table g (name text primary key, id bigint not null);
grant select on g to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- Task 84c (Ruling EN153): the server's step after a member's offer_publish or stip_ask_client made a link (its id; null when none was
-- made): document_link_issue_token, as the service role, gives it this token's hash. True when a link was made.
create function pg_temp.issued(p_link bigint, p_hash bytea) returns boolean language plpgsql as $$
declare
  v_role text := current_setting('role');
begin
  if p_link is null then
    return false;
  end if;
  perform set_config('role', 'service_role', true);
  perform public.document_link_issue_token(l.client_id, l.id, p_hash, l.expires_at) from public.document_links l where l.id = p_link;
  perform set_config('role', v_role, true);
  return true;
end $$;

-- A granted authorization of contact ca under A's published text of its kind, as link_authorize writes it (an application carries its
-- deal in the scope and on the row). Superuser only.
create function pg_temp.grant_auth(p_name text, p_kind text, p_scope jsonb) returns bigint language sql as $$
  with a as (
    insert into public.authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope)
    select t.client_id, fx.ca, (p_scope ->> 'opportunity_id')::bigint, t.kind, t.id, t.body_sha256, 'granted', p_scope
    from public.authorization_texts t, fx
    where t.client_id = fx.a and t.kind = p_kind
    returning id)
  insert into g (name, id) select p_name, id from a returning id
$$;

-- the problem codes of a check, in order
create function pg_temp.codes(p_check jsonb) returns text[] language sql as $$
  select coalesce(array_agg(p ->> 'code' order by n), '{}') from jsonb_array_elements(p_check -> 'problems') with ordinality e (p, n)
$$;

-- ---------------------------------------------------------------- helpers and catalog (superuser)

select is(
  (select array_agg(private.lender_class_words(c) order by c)
   from unnest(array['bank_sba', 'card_issuer', 'equipment', 'marketplace', 'mca', 'personal', 'revenue_based', 'term']) c),
  array['Banks and SBA lenders', 'Card issuers', 'Equipment finance lenders', 'Lending marketplaces (they pass your file to many lenders)',
        'Merchant cash advance providers', 'Personal loan lenders', 'Revenue-based financing providers', 'Term loan lenders'],
  'lender_class_words says every lender class in LENDER_CLASS_LABELS''s words');
select is(
  (select array_agg(private.product_kind(p) order by n) from unnest(public.funding_product_options()) with ordinality u (p, n)),
  array['open_end', 'commercial_loan', null, 'commercial_loan', 'commercial_loan', 'sales_based', 'sales_based', null, null, null],
  'product_kind maps every funding product: line of credit open-end, term, SBA and equipment commercial loans, MCA and revenue-based sales-based, cards and personal products none');
select is(
  (select count(*) from pg_proc p
   where p.oid in ('public.package_check(bigint, bigint, text, text)'::regprocedure, 'public.submission_package(bigint, bigint, text, text, text, boolean)'::regprocedure,
                   'public.submission_mark_sent(bigint, bigint[], text[])'::regprocedure, 'public.submission_set_status(bigint, text, text)'::regprocedure,
                   'public.offer_publish(bigint, bigint, text, timestamptz)'::regprocedure)
     and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""'] and p.provolatile = 'v'
     and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')),
  5::bigint, 'the five submission functions are volatile security definer, owned by postgres, with an empty search_path, for members only');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['private.lender_class_words(text)', 'private.product_kind(text)', 'private.offers_guard()']) f,
        unnest(array['anon', 'authenticated']) r),
  array[false, false, false, false, false, false], 'no API role executes the private helpers');
select is(public.authorization_scope_keys('credit_pull'), array['lender_ids', 'lender_names', 'pull_type'],
  'a credit-pull request may name the lenders that check (Task 24, carry 5)');
-- Task 25
select is(
  (select count(*) from pg_proc p
   where p.oid in ('public.link_disclosure_open(bigint, bytea, bigint)'::regprocedure, 'public.link_offer_choice(bigint, bytea, bigint, text, text)'::regprocedure,
                   'public.link_disclosure_key(bigint, bytea, bigint)'::regprocedure)
     and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""'] and p.provolatile = 'v'
     and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
     and has_function_privilege('service_role', p.oid, 'execute')),
  3::bigint, 'the link''s offer functions are volatile postgres-owned definers (FC1: they read the vault''s keys), for the link''s service role only');
select ok((select not p.prosecdef and p.proconfig @> array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute')
                  and has_function_privilege('authenticated', p.oid, 'execute')
           from pg_proc p where p.oid = 'public.stip_ask_client(bigint, timestamptz, timestamptz)'::regprocedure),
  'stip_ask_client is a member invoker with an empty search_path: it writes only what members may write');
select is(to_regprocedure('public.offer_publish(bigint, bigint, text)'), null, 'offer_publish always takes the expiry of a link it may make (carry 3; its token is the server''s, EN153)');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['private.stip_request_received()', 'private.document_link_reminder_sync()']) f,
        unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, false], 'no API role executes the stip and reminder triggers');

-- ---------------------------------------------------------------- owner M (MFA done): the check
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;

select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'data_sharing',
  'no data-sharing authorization naming the lender or its class: refused');
select is((select count(*) from tasks where title = 'Get the client''s authorization to share their file with Example Capital (Demo)'), 1::bigint, '... with one task');
select is((select pg_temp.codes(package_check(deal, l1, 'Term loan')) from fx), array['data_sharing', 'credit_pull', 'application', 'fee_terms'],
  'every missing record is named, in order');
select is((select count(*) from tasks where title like 'Get the client''s authorization to share%'), 1::bigint, 'a second check adds no second task');
select is((select count(*) from tasks where opportunity_id = (select deal from fx) and done_at is null), 4::bigint, 'each problem has one open task on the deal');
reset role;
update tasks set done_at = now() where title = 'Get the client''s authorization to share their file with Example Capital (Demo)';
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select package_check(deal, l1, 'Term loan') from fx$$, 'the check runs again once the data-sharing task is done');
select is((select count(*) filter (where done_at is null) || ':' || count(*) from tasks
           where title = 'Get the client''s authorization to share their file with Example Capital (Demo)'), '1:2',
  'a done task does not hold back the problem: it gets one new open task');

reset role;
select pg_temp.grant_auth('ds_l2', 'data_sharing', (select jsonb_build_object('lender_ids', jsonb_build_array(l2), 'lender_names', '["Sample Funding (Demo)"]'::jsonb) from fx));
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'data_sharing', 'an authorization for another lender does not count');

reset role;
select pg_temp.grant_auth('ds_class', 'data_sharing', '{"lender_classes": ["Term loan lenders"]}');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'credit_pull',
  'an authorization naming the lender''s class in words counts');
select lives_ok($$select authorization_revoke((select id from g where name = 'ds_class'), null)$$, 'the client revokes it');
select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'data_sharing', 'a revoked authorization does not count');

-- a grant naming lenders by id names them by the ids: another lender renamed since to one of its names is not covered
reset role;
update lenders set name = 'Sample Funding (Old)' where id = (select l2 from fx);
update lenders set name = 'Sample Funding (Demo)' where id = (select l1 from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'data_sharing',
  'a grant naming lenders by id does not cover another lender renamed since to one of its names');
reset role;
update lenders set name = 'Example Capital (Demo)' where id = (select l1 from fx);
update lenders set name = 'Sample Funding (Demo)' where id = (select l2 from fx);

reset role;
select pg_temp.grant_auth('ds_name', 'data_sharing', '{"lender_names": ["Example Capital (Demo)"]}');
select pg_temp.grant_auth('cp_hard', 'credit_pull', '{"pull_type": "hard"}');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'credit_pull',
  'a hard-pull authorization does not cover a soft-pull lender');
select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'message' from fx),
  'Get the client''s soft credit pull authorization for Example Capital (Demo)', '... and the problem names the pull type the lender states');
select is((select package_check(deal, l1, 'Equipment') -> 'problems' -> 0 from fx),
  '{"code": "credit_pull", "message": "Enter Example Capital (Demo)''s credit pull type for Equipment first"}'::jsonb,
  'a lender with no stated pull type for the product: enter it first, never a guess');

-- Task 24 (carry 5): a credit-pull grant may name its lenders. One naming other lenders does not count; one naming this lender by id, or
-- by name (naming no ids), does. Each is revoked after its case (revokes_id), so the grants below are the ones the later cases rely on.
reset role;
select pg_temp.grant_auth('cp_l2', 'credit_pull', (select jsonb_build_object('pull_type', 'soft', 'lender_ids', jsonb_build_array(l2),
  'lender_names', '["Sample Funding (Demo)"]'::jsonb) from fx));
select pg_temp.grant_auth('cp_n2', 'credit_pull', '{"pull_type": "soft", "lender_names": ["Sample Funding (Demo)"]}');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'credit_pull',
  'a soft-pull authorization naming another lender, by id or by name, does not count');
reset role;
select pg_temp.grant_auth('cp_l1', 'credit_pull', (select jsonb_build_object('pull_type', 'soft', 'lender_ids', jsonb_build_array(l1),
  'lender_names', '["Example Capital (Demo)"]'::jsonb) from fx));
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select pg_temp.codes(package_check(deal, l1, 'Term loan')) from fx), array['application', 'fee_terms'],
  'a soft-pull authorization naming the lender by id counts');
select is((select package_check(deal, l1, 'Term loan') -> 'authorization_ids' from fx) @> (select to_jsonb(id) from g where name = 'cp_l1'), true,
  '... and is the grant the check relies on');
select lives_ok($$select authorization_revoke((select id from g where name = 'cp_l1'), null)$$, 'the client revokes the one naming the lender by id');
reset role;
select pg_temp.grant_auth('cp_n1', 'credit_pull', '{"pull_type": "soft", "lender_names": ["Example Capital (Demo)"]}');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select pg_temp.codes(package_check(deal, l1, 'Term loan')) from fx), array['application', 'fee_terms'],
  'a soft-pull authorization naming the lender by name counts');
select lives_ok($$select authorization_revoke((select id from g where name = 'cp_n1'), null)$$, 'the client revokes that one too');
-- fix round 1, M2: a pull grant naming lenders by id names them by the ids, as for data sharing: cp_l2 (ids [l2], names ["Sample Funding
-- (Demo)"]) does not cover l1 renamed since to that name. cp_n2 (that name, no ids) would, so it is revoked first.
select lives_ok($$select authorization_revoke((select id from g where name = 'cp_n2'), null)$$, 'the client revokes the name-only grant');
reset role;
update lenders set name = 'Sample Funding (Old)' where id = (select l2 from fx);
update lenders set name = 'Sample Funding (Demo)' where id = (select l1 from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select ok((select 'credit_pull' = any (pg_temp.codes(package_check(deal, l1, 'Term loan'))) from fx),
  'a pull grant naming lenders by id does not cover another lender renamed since to one of its names');
reset role;
update lenders set name = 'Example Capital (Demo)' where id = (select l1 from fx);
update lenders set name = 'Sample Funding (Demo)' where id = (select l2 from fx);
-- a pull grant naming another lender by id alone (no names; written here as the superuser, the link never does) does not count either
select pg_temp.grant_auth('cp_ids2', 'credit_pull', (select jsonb_build_object('pull_type', 'soft', 'lender_ids', jsonb_build_array(l2)) from fx));
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select pg_temp.codes(package_check(deal, l1, 'Term loan')) from fx), array['credit_pull', 'application', 'fee_terms'],
  'a pull grant naming another lender by id alone does not count');

reset role;
select pg_temp.grant_auth('cp_soft', 'credit_pull', '{"pull_type": "soft"}');
select pg_temp.grant_auth('app_card_b', 'application', (select jsonb_build_object('opportunity_id', deal, 'lender_names', '["Example Capital (Demo)"]'::jsonb,
  'product', 'Business credit card', 'issuer', 'Issuer B') from fx));
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Business credit card', 'Issuer A') -> 'problems' -> 0 ->> 'code' from fx), 'application',
  'cards need one application authorization per issuer');
select is((select package_check(deal, l1, 'Business credit card', 'Issuer B') -> 'ok' from fx), 'true'::jsonb,
  'the issuer the client authorized counts, and a card deal carries no client fee');
select is((select pg_temp.codes(package_check(deal, l1, 'Business credit card')) from fx), array['application'],
  'a card package with no issuer matches no application authorization');

reset role;
select pg_temp.grant_auth('app_term', 'application', (select jsonb_build_object('opportunity_id', deal, 'lender_ids', jsonb_build_array(l1),
  'lender_names', '["Example Capital (Demo)"]'::jsonb, 'product', 'Term loan') from fx));
select pg_temp.grant_auth('app_sba', 'application', (select jsonb_build_object('opportunity_id', deal_sba, 'lender_ids', jsonb_build_array(l1),
  'product', 'SBA') from fx));
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'fee_terms', 'a fee deal without fee terms is refused');
select is((select package_check(deal_mo, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'application',
  'an application authorization for another deal does not count');
select is((select pg_temp.codes(package_check(deal_sba, l1, 'SBA')) from fx), array['sba_form_159'],
  'an SBA deal without Form 159 is refused, and needs no fee terms');
select is((select package_check(deal_sba, l1, 'SBA') -> 'problems' -> 0 ->> 'message' from fx),
  'Complete SBA Form 159: agent, payer, amounts, itemization over $2,500, SAM check', '... with the Form 159 task');

reset role;
update lender_agreements set extra_client_fee_allowed = false where id = (select agr from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Term loan') -> 'ok' from fx), 'true'::jsonb, 'an agreement that bars extra fees needs no fee terms');

reset role;
update lender_agreements set extra_client_fee_allowed = null where id = (select agr from fx);
select pg_temp.grant_auth('fee', 'fee_terms', '{}');
select pg_temp.grant_auth('app_mo', 'application', (select jsonb_build_object('opportunity_id', deal_mo, 'lender_ids', jsonb_build_array(l1),
  'product', 'Term loan') from fx));
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Term loan') ->> 'ok' from fx), 'true', 'the check passes when every record is on file');
select is((select package_check(deal, l1, 'Term loan') -> 'authorization_ids' from fx),
  (select jsonb_agg(id order by id) from g where name in ('ds_name', 'cp_soft', 'app_term', 'fee')),
  'the passing check returns the authorization ids it relied on');
select is((select package_check(deal_mo, l1, 'Term loan') -> 'ok' from fx), 'true'::jsonb,
  'a state rule requiring broker registration with none on file does not refuse (FR36)');
select is((select pg_temp.codes(package_check(deal, l2, 'Term loan')) from fx), array['lender', 'credit_pull', 'application'],
  'the lender comes first, before the records (FR45); the grant naming L2 by id covers its data sharing');
select is((select package_check(deal, l2, 'Term loan') -> 'problems' -> 0 ->> 'message' from fx),
  'Upload the signed agreement with Sample Funding (Demo) before submitting.', 'an active lender with no active agreement: upload it first');
select is((select package_check(deal, l3, 'Business credit card', 'Issuer B') -> 'problems' -> 0 ->> 'message' from fx),
  'Sign an agreement with Third Lender (Demo) before submitting.', 'a prospect lender: sign an agreement first');
select throws_ok($$select package_check(deal, l1, 'Payday loan') from fx$$, '22023', null, 'the product is one of the funding products');

-- ---------------------------------------------------------------- packaging
-- the package runs in its own statement: a statement's own snapshot does not see a row its function call inserts
select lives_ok($$select submission_package(deal, l1, 'Term loan', null, 'portal', false) from fx$$, 'a passing check packages the submission');
select is((select authorization_ids from submissions where channel = 'portal'),
  (select array_agg(id order by id) from g where name in ('ds_name', 'cp_soft', 'app_term', 'fee')),
  'the passing check returns the authorization ids the submission records');
select is((select status || ':' || channel || ':' || product || ':' || (stacking_ack_by is null) from submissions), 'packaged:portal:Term loan:true',
  'the submission starts packaged, with its channel and product, and no stacking acknowledgement');
select throws_ok($$select submission_package(deal, l2, 'Term loan', null, 'portal', false) from fx$$, 'CR022', null, 'a check that does not pass refuses the package');
select throws_ok($$select submission_package(deal, l1, 'Term loan', null, 'fax', false) from fx$$, '22023', null, 'the channel is one the lenders use');
-- C572: one open package per lender on a deal, checked under the deal lock, so two presses at the same moment cannot both make one
select throws_ok($$select submission_package(deal, l1, 'Term loan', null, 'portal', false) from fx$$, 'CR042',
  'This lender already has a package open on this deal. Find it in its row.', 'a second package for a lender while its first is open is refused');

-- the stacking cases below package L1 on deal again: s1 (and then s2) are closed for that, as the superuser, and reopened after them, so
-- the sends and decisions further down still have them
reset role;
update submissions set status = 'withdrawn' where channel = 'portal';
update opportunities set custom = custom || '{"positions": 2}' where id = (select deal from fx);
update lenders set bans_double_funding = true where id = (select l1 from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select submission_package(deal, l1, 'Term loan', null, 'portal', false) from fx$$, 'CR022', null, 'a stacking situation needs an acknowledgement');
select lives_ok($$select submission_package(deal, l1, 'Term loan', null, 'email', true) from fx$$, 'acknowledged, it is packaged');
select is((select stacking_ack_by::text || ':' || (stacking_ack_at is not null) from submissions where channel = 'email'),
  '11111111-1111-1111-1111-111111111111:true', 'the acknowledgement is recorded with who and when');

reset role;
update opportunities set custom = custom || '{"positions": 0}' where id = (select deal from fx);
update lenders set bans_double_funding = null where id = (select l1 from fx);
update submissions set status = 'withdrawn' where channel = 'email';
create temp table s as
select
  (select id from submissions where channel = 'portal') as s1,
  (select id from submissions where channel = 'email') as s2;
grant select on s to authenticated;

-- the stacking rule's other branch: another lender's open submission on the deal (positions 0 here)
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids) select a, deal, l2, 'Term loan', '{}' from fx;
update lenders set bans_double_funding = true where id = (select l1 from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select submission_package(deal, l1, 'Term loan', null, 'api', false) from fx$$, 'CR022', null,
  'another lender''s open submission on the deal is a stacking situation too');
reset role;
update submissions set status = 'withdrawn' where lender_id = (select l2 from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select submission_package(deal, l1, 'Term loan', null, 'api', false) from fx$$,
  'a withdrawn submission is closed');
reset role;
update lenders set bans_double_funding = null where id = (select l1 from fx);
update submissions set status = 'packaged' where id in (select s1 from s union all select s2 from s);
create temp table s3 as select (select id from submissions where channel = 'api') as id;
grant select on s3 to authenticated;

-- ---------------------------------------------------------------- marking sent
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;

select lives_ok($$select submission_mark_sent(s1, array[statement], array['monthly_revenue_stated', 'vault:ssn']) from s, fx$$,
  'the owner marks the package sent with the documents and answers used');
select is((select status || ':' || submitted_by || ':' || (submitted_at is not null) || ':' || document_ids::text || ':' || field_keys::text from submissions where id = (select s1 from s)),
  'submitted:11111111-1111-1111-1111-111111111111:true:{' || (select statement from fx) || '}:{monthly_revenue_stated,vault:ssn}',
  'sent: the time, who, and exactly the documents and field keys used');
select is((select follow_up_due_at from submissions where id = (select s1 from s)), (select due3 from fx),
  'no stated turn time: the follow-up is due 3 business days later at 17:00 in the client''s time zone (NO_REPLY_BUSINESS_DAYS)');
select is((select t.title || ':' || t.due_at::text || ':' || t.assignee_user_id
           from tasks t join submissions u on u.follow_up_task_id = t.id where u.id = (select s1 from s)),
  'Follow up: Example Capital (Demo), Term loan submission:' || (select due3 from fx)::text || ':11111111-1111-1111-1111-111111111111',
  'the follow-up task is on the deal, due then, for the caller when the deal has no owner');
select is((select stage_id from opportunities where id = (select deal from fx)), (select submitted_stage from fx), 'the deal moves to Submitted');
select is((select count(*) from activities where opportunity_id = (select deal from fx) and type = 'stage_change'
             and (body ->> 'to_stage_id')::bigint = (select submitted_stage from fx)), 1::bigint,
  '... with one stage change in its history');
select throws_ok($$select submission_mark_sent(s1, '{}', '{}') from s$$, '22023', null, 'a package is marked sent once');
select throws_ok($$select submission_mark_sent(s2, array[doc_c], '{}') from s, fx$$, '22023', null, 'a document of another client is refused');
select throws_ok($$select submission_mark_sent(s2, '{}', array['']) from s$$, '22023', null, 'a blank field key is refused');

reset role;
update lenders set turn_time_hours = 4 where id = (select l1 from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select submission_mark_sent(s2, '{}', '{}') from s$$, 'an email package with nothing to upload is marked sent');
select is((select follow_up_due_at from submissions where id = (select s2 from s)), now() + interval '4 hours', 'a stated turn time: the follow-up is due that many hours later');

-- the check runs again at the send (M1)
select lives_ok($$select authorization_revoke((select id from g where name = 'ds_name'), null)$$, 'the client revokes data sharing after packaging');
select throws_ok($$select submission_mark_sent(id, '{}', '{}') from s3$$, 'CR022', null, 'a consent revoked after packaging stops the send');
reset role;
select pg_temp.grant_auth('ds_name2', 'data_sharing', '{"lender_names": ["Example Capital (Demo)"]}');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select lender_set_status(l1, 'paused') from fx$$, 'the owner pauses Example Capital after packaging');
select throws_ok($$select submission_mark_sent(id, '{}', '{}') from s3$$, 'CR022', null, 'a lender paused after packaging stops the send');
select lives_ok($$select lender_set_status(l1, 'active') from fx$$, 'and resumes it');
select lives_ok($$select submission_mark_sent(id, '{}', '{}') from s3$$, 'with the consent given again and the lender active, the package is sent');
select is((select authorization_ids from submissions where id = (select id from s3)),
  (select array_agg(id order by id) from g where name in ('ds_name2', 'cp_soft', 'app_term', 'fee')),
  'the send records the grants in force when it was sent');

-- a deal already past Submitted is never moved back
reset role;
update opportunities set custom = custom || '{"sba_form_159_done_on": "2026-10-01"}' where id = (select deal_sba from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select submission_mark_sent(submission_package(deal_sba, l1, 'SBA', null, 'portal', false), '{}', '{}') from fx$$,
  'an SBA deal with Form 159 done is packaged and sent');
select is((select stage_id from opportunities where id = (select deal_sba from fx)), (select decisions_stage from fx), 'a deal past Submitted stays where it is');

-- decisions
select throws_ok($$select submission_set_status(s2, 'declined', null) from s$$, '22023', null, 'a decline needs its reason code');
select throws_ok($$select submission_set_status(s2, 'offer', 'credit') from s$$, '22023', null, 'only a decline carries a reason code');
select throws_ok($$select submission_set_status(s2, 'submitted', null) from s$$, '22023', null, 'Submitted is set by marking the package sent');
select lives_ok($$select submission_set_status(s2, 'declined', 'stacking') from s$$, 'a decline with its code is recorded');
select is((select status || ':' || decline_code || ':' || (decided_at = now()) from submissions where id = (select s2 from s)), 'declined:stacking:true',
  'the decline, its code and the decision time');
select throws_ok($$select submission_set_status(s2, 'offer', null) from s$$, '22023', 'A submission cannot go from declined to offer.',
  'a decline is final (FR46)');
-- the happy path (FR46): forward only, stips_requested back to in_underwriting, a step may be skipped
select lives_ok($t$do $d$ declare x text; begin
    foreach x in array array['acknowledged', 'in_underwriting', 'stips_requested', 'in_underwriting', 'offer'] loop
      perform submission_set_status((select s1 from s), x, null);
    end loop; end $d$$t$, 'acknowledged, in underwriting, stips requested and back, then an offer');
select is((select status || ':' || (decided_at = now()) from submissions where id = (select s1 from s)), 'offer:true', 'an offer is the first decision');
select throws_ok($$select submission_set_status(s1, 'withdrawn', null) from s$$, '22023', 'A submission cannot go from offer to withdrawn.',
  'an offer is not withdrawn: it is declined');
select throws_ok($$select submission_set_status(s1, 'funded', null) from s$$, '22023', 'A submission cannot go from offer to funded.',
  'funded only after the client''s choice is on record (accepted)');
reset role;
update submissions set decided_at = '2026-01-02 10:00+00' where id = (select s1 from s);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
-- FR47 (Task 25): the client's choice comes first; the link records it (link_offer_choice, at the end of this file), as the superuser here
select throws_ok($$select submission_set_status(s1, 'accepted', null) from s$$, '22023',
  'Record the client''s choice first: they choose the offer on their link.', 'accepted needs the client''s choice on record first (FR47)');
reset role;
insert into offers (client_id, submission_id, opportunity_id, published_at, no_disclosure_reason, client_choice, chosen_at)
  select a, s1, deal, now(), 'small_provider', 'accepted', now() from fx, s;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select submission_set_status(s1, 'accepted', null) from s$$, 'the offer is accepted once the client chose it');
select lives_ok($$select submission_set_status(s1, 'funded', null) from s$$, 'accepted, then funded');
select is((select status || ':' || (decided_at = '2026-01-02 10:00+00') from submissions where id = (select s1 from s)), 'funded:true',
  'decided_at keeps the first decision');
select is((select (offer_at = now()) || ':' || (funded_at = now()) || ':' || (submitted_at = now())
           from submissions where id = (select s1 from s)), 'true:true:true',
  'the clocks keep when it was sent, when the offer came and when it was funded (Task 25, carry 10)');
select throws_ok($$select submission_set_status(s1, 'acknowledged', null) from s$$, '22023', 'A submission cannot go from funded to acknowledged.',
  'a funded submission does not go back');
select throws_ok($$select submission_set_status(s1, 'declined', 'other') from s$$, '22023', 'A submission cannot go from funded to declined.',
  'funded is final: it is not declined after');
select lives_ok($t$do $d$ begin
    perform submission_set_status((select id from submissions where product = 'SBA'), 'offer', null);
    perform submission_set_status((select id from submissions where product = 'SBA'), 'declined', 'other');
  end $d$$t$, 'an offer can still end in a decline');
select lives_ok($$select submission_set_status(id, 'withdrawn', null) from s3$$, 'a sent submission can be withdrawn');
select throws_ok($$select submission_set_status(id, 'acknowledged', null) from s3$$, '22023', 'A submission cannot go from withdrawn to acknowledged.',
  'a withdrawal is final');
select lives_ok($$select submission_set_status(submission_package(deal_mo, l1, 'Term loan', null, 'portal', false), 'withdrawn', null) from fx$$,
  'a package never sent can be withdrawn');
select is((select status || ':' || (submitted_at is null) from submissions where opportunity_id = (select deal_mo from fx)), 'withdrawn:true',
  '... and has no send time');
-- C572: L1's earlier packages on deal are all closed now (s1 funded, s2 declined, s3 withdrawn), so it may have another
select is((select array_agg(status order by id) from submissions where opportunity_id = (select deal from fx) and lender_id = (select l1 from fx)),
  array['funded', 'declined', 'withdrawn'], 'the lender''s packages on the deal are funded, declined and withdrawn');
select lives_ok($$select submission_set_status(submission_package(deal, l1, 'Term loan', null, 'portal', false), 'withdrawn', null) from fx$$,
  'once the lender''s earlier packages are closed, another is allowed (withdrawn again at once)');
-- C572, cards (fix round 1, EN892): one package per issuer and card, as one authorization per issuer and card, so a card lender's open
-- package for one issuer leaves room for another issuer, never a second for the same one
reset role;
select pg_temp.grant_auth('app_card_a', 'application', (select jsonb_build_object('opportunity_id', deal, 'lender_names', '["Example Capital (Demo)"]'::jsonb,
  'product', 'Business credit card', 'issuer', 'Issuer A') from fx));
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select submission_package(deal, l1, 'Business credit card', 'Issuer A', 'portal', false) from fx$$, 'a card package for Issuer A');
select lives_ok($$select submission_package(deal, l1, 'Business credit card', 'Issuer B', 'portal', false) from fx$$,
  'a card package for Issuer B while the same lender''s Issuer A package is open');
select throws_ok($$select submission_package(deal, l1, 'Business credit card', 'Issuer B', 'portal', false) from fx$$, 'CR042',
  'This lender already has a package open on this deal. Find it in its row.', '... and a second for Issuer B while its first is open is refused');
-- the card rows below are Issuer B's alone
reset role;
delete from submissions where issuer = 'Issuer A';
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select submission_set_status(id, 'offer', null) from submissions where product = 'Business credit card'$$,
  '22023', null, 'a package not yet sent has no decision');
select throws_ok($$select submission_set_status(id, 'declined', 'credit') from submissions where product = 'Business credit card'$$,
  '22023', 'A submission cannot go from packaged to declined.', 'a package never sent is withdrawn, not declined');

-- ---------------------------------------------------------------- offers: figures by members, publishing through offer_publish
select lives_ok($$insert into offers (client_id, submission_id, opportunity_id, amount_cents, basis_amount_cents, rate_text, fees_text)
  select a, s1, deal, 30000000, 30000000, '1.25 factor', 'Origination 2%' from fx, s$$, 'a member records an offer''s figures');
select throws_ok($$insert into offers (client_id, submission_id, opportunity_id, amount_cents, published_at) select a, s1, deal, 1, now() from fx, s$$,
  '42501', null, 'a member cannot insert a published offer');
select throws_ok($$update offers set no_disclosure_reason = 'small_provider'$$, '42501', null, 'a member cannot set the disclosure fields directly');
select throws_ok($$update offers set fees_text = 'SSN 123-45-6789'$$, 'CR020', null, 'an offer''s text refuses a sensitive number');

create temp table o as select (select id from offers where basis_amount_cents = 30000000) as offer;
grant select on o to authenticated;

select throws_ok($$select offer_publish(offer, null, 'over_threshold') from o$$, 'CR023', null, 'a $300,000 CA offer is not over the $500,000 threshold');
select throws_ok($$select offer_publish(offer, null, 'no_state_rule') from o$$, 'CR023', null, 'CA has a rule for commercial loans: no_state_rule is refused');
select throws_ok($$select offer_publish(offer, statement, null) from o, fx$$, 'CR023', null, 'a bank statement is not a lender disclosure');
select throws_ok($$select offer_publish(offer, disclosure, 'small_provider') from o, fx$$, '22023', null, 'a disclosure or a reason, not both');
select throws_ok($$select offer_publish(offer, disclosure_mo, null) from o, fx$$, 'CR023', null, 'the disclosure is one on the offer''s own deal');
select throws_ok($$select offer_publish(offer, disclosure_pending, null) from o, fx$$, 'CR023', null, 'the disclosure is a stored file');
select lives_ok($$insert into offers (client_id, submission_id, opportunity_id, amount_cents) select a, s1, deal, 1234 from fx, s$$,
  'an offer with no basis amount stated');
select throws_ok($$select offer_publish(id, null, 'over_threshold') from offers where amount_cents = 1234$$, 'CR023', null,
  'with no basis amount, over_threshold cannot be true');
reset role;
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids) select a, deal_nostate, l1, 'Term loan', '{}' from fx;
insert into offers (client_id, submission_id, opportunity_id, amount_cents)
  select client_id, id, opportunity_id, 2000000 from submissions where opportunity_id = (select deal_nostate from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select offer_publish(id, null, 'no_state_rule') from offers where opportunity_id = (select deal_nostate from fx)$$, 'CR023', null,
  'a term loan on a deal with no state: no_state_rule is refused');
select lives_ok($$select offer_publish(id, null, null) from offers where opportunity_id = (select deal_nostate from fx)$$,
  'EN642: an offer with no disclosure and no reason is published (the lender sends its disclosure)');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, offer_id) select a, link, 'offer', 9, offer from fx, o$$,
  '42501', null, 'a member cannot put an offer on the link');

select lives_ok($$insert into offers (client_id, submission_id, opportunity_id, amount_cents, basis_amount_cents)
  select a, s1, deal, v, v from fx, s, (values (50000000), (60000000)) x (v)$$, 'two more offers: at the cap and over it');
select throws_ok($$select offer_publish(id, null, 'over_threshold') from offers where basis_amount_cents = 50000000$$, 'CR023', null,
  'an offer at the cap of an inclusive rule is within it');
select lives_ok($$select offer_publish(id, null, 'over_threshold') from offers where basis_amount_cents = 60000000$$,
  'a $600,000 offer is over the $500,000 threshold');

select lives_ok($$select offer_publish(offer, disclosure, null) from o, fx$$, 'an attached disclosure publishes the offer');
select is((select (published_at = now()) || ':' || (disclosure_sent_at = now()) || ':' || (disclosure_document_id = (select disclosure from fx))
           from offers where id = (select offer from o)), 'true:true:true', 'published, with the disclosure and when it was sent');
select is((select array_agg(kind || ':' || position || ':' || status || ':' || scope::text order by position) from document_requests
           where offer_id is not null),
  array['offer:2:needed:{}', 'offer:3:needed:{}'], 'each published offer is a request on the deal''s newest open link, with no scope');
select is_empty($$update offers set amount_cents = 1 where id = (select offer from o) returning id$$, 'a published offer cannot change');
select throws_ok($$select offer_publish(offer, disclosure, null) from o, fx$$, '22023', null, 'an offer is published once');
reset role;
select throws_ok($$update offers set amount_cents = 1 where id = (select offer from o)$$, '42501', null, 'not even the superuser changes a published offer''s figures');

-- a card offer: no commercial-financing rule covers it
select lives_ok($$insert into offers (client_id, submission_id, opportunity_id, amount_cents)
  select u.client_id, u.id, u.opportunity_id, 1000000 from submissions u where u.product = 'Business credit card'$$, 'a card offer');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select offer_publish(id, null, 'no_state_rule') from offers where amount_cents = 1000000$$, 'no state rule covers a card: no_state_rule is accepted');

-- the link's service role (Task 25) records the client's choice, once, and nothing else (M5)
reset role;
grant select on o to service_role;
set local request.jwt.claims = '';
set local role service_role;
select lives_ok($$update offers set client_choice = 'accepted', chosen_at = now(), chosen_user_agent = 'Demo browser' where id = (select offer from o)$$,
  'the link records the client''s choice on a published offer');
select throws_ok($$update offers set client_choice = 'declined', chosen_at = now() where id = (select offer from o)$$, '42501', null,
  'the choice is recorded once');
select throws_ok($$update offers set chosen_user_agent = 'Other browser' where id = (select offer from o)$$, '42501', null,
  'and so is the browser it was made in');
select throws_ok($$update offers set published_at = null where id = (select offer from o)$$, '42501', null, 'the service role cannot unpublish an offer');
reset role;

-- the deal's newest open link gets the offer; a cap that is not inclusive (TX-style) is passed at exactly the cap; a full link refuses
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select a, ca, deal, sha256(convert_to('submissions-second', 'UTF8')), now() + interval '14 days' from fx;
update state_rules set max_inclusive = false where state = 'CA';
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select offer_publish(id, null, 'over_threshold') from offers where basis_amount_cents = 50000000$$,
  'under a cap that is not inclusive, an offer at exactly the cap is over it');
select is((select (l.token_hash = sha256(convert_to('submissions-second', 'UTF8'))) || ':' || r.position
           from document_requests r join document_links l on l.id = r.link_id
           join offers f on f.id = r.offer_id where f.basis_amount_cents = 50000000), 'true:1', 'the offer goes on the deal''s newest open link');
reset role;
insert into document_requests (client_id, link_id, kind, position, title, class)
  select l.client_id, l.id, 'document', n, 'Document ' || n, 'business_document'
  from document_links l, generate_series(2, 50) n where l.token_hash = sha256(convert_to('submissions-second', 'UTF8'));
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select offer_publish(id, null, null) from offers where amount_cents = 1234$$, '22023', null,
  'a link that already asks for 50 items refuses the offer ...');
select is((select published_at from offers where amount_cents = 1234), null, '... and the offer stays unpublished');

-- ---------------------------------------------------------------- the request guard: recipients and stips
reset role;
insert into submission_stips (client_id, submission_id, title) select a, s1, 'Voided check' from fx, s;
insert into submission_stips (client_id, submission_id, title)
  select u.client_id, u.id, 'Form 159 copy' from submissions u where u.opportunity_id = (select deal_sba from fx);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;

select lives_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select fx.a, fx.link, 'authorization', 10, 'Text', 'data_sharing', t.id, '{"lender_names": ["Example Capital (Demo)"]}'
  from fx join authorization_texts t on t.client_id = fx.a and t.kind = 'data_sharing'$$,
  'a data-sharing request may name its lender by name instead of a class');
select lives_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select fx.a, fx.link, 'authorization', 11, 'Text', 'application', t.id, jsonb_build_object('lender_ids', jsonb_build_array(fx.l1), 'product', 'Term loan')
  from fx join authorization_texts t on t.client_id = fx.a and t.kind = 'application'$$,
  'an application request may name its lender by id instead of an issuer');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select fx.a, fx.link, 'authorization', 12, 'Text', 'data_sharing', t.id, '{"data_classes": ["Bank statements"]}'
  from fx join authorization_texts t on t.client_id = fx.a and t.kind = 'data_sharing'$$,
  '23514', null, 'a data-sharing request still names a recipient');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select fx.a, fx.link, 'authorization', 12, 'Text', 'data_sharing', t.id, '{"lender_ids": []}'
  from fx join authorization_texts t on t.client_id = fx.a and t.kind = 'data_sharing'$$,
  '22023', null, 'an empty list of lender ids names no one');
select lives_ok($$insert into document_requests (client_id, link_id, kind, position, title, class, stip_id)
  select fx.a, fx.link, 'stip', 13, 'Voided check', 'business_document', (select id from submission_stips where title = 'Voided check') from fx$$,
  'a member asks for a stip on the link of its deal, naming the stip');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, class, stip_id)
  select fx.a, fx.link, 'stip', 14, 'Form 159 copy', 'business_document', (select id from submission_stips where title = 'Form 159 copy') from fx$$,
  '22023', null, 'a stip of another deal is not asked on this link');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, class, stip_id)
  select fx.a, fx.link, 'document', 14, 'Voided check', 'business_document', (select id from submission_stips where title = 'Voided check') from fx$$,
  '23514', null, 'only a stip request names a stip');
select lives_ok($$delete from submission_stips where title = 'Voided check'$$, 'a stip only asked of the client can be deleted');
select is((select count(*) from document_requests where stip_id is not null), 0::bigint, '... and its request goes with it');
reset role;
insert into submission_stips (client_id, submission_id, title) select a, s1, 'Lease copy' from fx, s;
insert into document_requests (client_id, link_id, kind, position, title, class, stip_id, status, received_at, vault_document_id)
  select a, link, 'stip', 15, 'Lease copy', 'business_document', (select id from submission_stips where title = 'Lease copy'), 'received', now(), statement
  from fx;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$delete from submission_stips where title = 'Lease copy'$$, '22023',
  'The client already sent a file for this condition. Mark it cleared instead.', 'a stip the client already answered cannot be deleted');
select throws_ok($$update submission_stips set submission_id = (select s2 from s) where title = 'Lease copy'$$, '42501', null, 'a stip stays on its submission');
select lives_ok($$update submission_stips set status = 'cleared' where title = 'Lease copy'$$, 'it is cleared instead');
reset role;
insert into submission_stips (client_id, submission_id, title) select a, s1, 'Bank letter' from fx, s;
insert into document_requests (client_id, link_id, kind, position, title, class, stip_id, vault_document_id)
  select a, link, 'stip', 16, 'Bank letter', 'business_document', (select id from submission_stips where title = 'Bank letter'), statement from fx;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$delete from submission_stips where title = 'Bank letter'$$, '22023', null,
  'a stip whose file the client began to upload cannot be deleted either');

-- ---------------------------------------------------------------- pausing a lender (FR45; the Task 21 carry)
reset role;
create temp table before_pause as select * from submissions where lender_id = (select l1 from fx) and status not in ('declined', 'funded');
grant select on before_pause to authenticated;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select lender_set_status(l1, 'paused') from fx$$, 'the owner pauses Example Capital');
select is((select package_check(deal, l1, 'Term loan') -> 'problems' -> 0 from fx),
  '{"code": "lender", "message": "Example Capital (Demo) is paused. Choose another lender or resume it."}'::jsonb, 'a paused lender gives lender first');
select is((select count(*) from submissions u join before_pause b using (id) where to_jsonb(u) = to_jsonb(b)), (select count(*) from before_pause),
  'pausing a lender leaves its open submissions as they were');
select throws_ok($$select submission_package(deal, l1, 'Term loan', null, 'portal', false) from fx$$, 'CR022', null, 'nothing new is packaged for a paused lender');
select lives_ok($$select lender_set_status(l3, 'offboarded') from fx$$, 'the owner offboards Third Lender');
select is((select package_check(deal, l3, 'Business credit card', 'Issuer B') -> 'problems' -> 0 ->> 'message' from fx), 'Third Lender (Demo) is offboarded.',
  'an offboarded lender is named as such');

-- ---------------------------------------------------------------- a deal with a send record stays (I1)
select throws_ok($$delete from opportunities where id = (select deal_sba from fx)$$, 'CR034',
  'This deal has submissions, offers or money on record and cannot be deleted. Move it to a closed stage instead.',
  'the owner cannot delete a deal whose submission was sent, with no offer');
select throws_ok($$delete from opportunities where id = (select deal_nostate from fx)$$, 'CR034', null,
  'nor one with a published offer on a package never sent');
reset role;
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids) select a, deal_pkg, l1, 'Term loan', '{}' from fx;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$delete from opportunities where id = (select deal_mo from fx)$$, 'CR034', null,
  'a deal whose only submission was withdrawn before it was sent is kept too');
select lives_ok($$delete from opportunities where id = (select deal_pkg from fx)$$, 'a deal with only a packaged submission can be deleted');
select is((select count(*) from submissions where opportunity_id = (select deal_pkg from fx)), 0::bigint, '... and the package goes with it');

-- ---------------------------------------------------------------- staff, and no oracle (C1 pattern)
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$delete from opportunities where id = (select deal from fx)$$, 'CR034', null, 'staff cannot delete a deal with sent submissions and published offers');
select is((select package_check(deal_mo, l1, 'Term loan') -> 'problems' -> 0 ->> 'code' from fx), 'lender', 'assigned staff run the check too');
select throws_ok($$select package_check(deal, lc, 'Term loan') from fx$$, '22023', 'lender not found', 'another agency''s real lender is not found ...');
select throws_ok($$select package_check(deal, 999999999, 'Term loan') from fx$$, '22023', 'lender not found', '... exactly as a lender that does not exist');

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select throws_ok($$select package_check(deal, l1, 'Term loan') from fx$$, '42501', 'client not found', 'an owner without MFA is refused');

do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select package_check(deal, l1, 'Term loan') from fx$$, '42501', 'client not found', 'package_check: another agency''s real deal ...');
select throws_ok($$select package_check(999999999, l1, 'Term loan') from fx$$, '42501', 'client not found', '... and a deal that does not exist give the same answer');
select throws_ok($$select submission_package(deal, l1, 'Term loan', null, 'portal', true) from fx$$, '42501', 'client not found',
  'submission_package: another agency''s real deal ...');
select throws_ok($$select submission_package(999999999, l1, 'Term loan', null, 'portal', true) from fx$$, '42501', 'client not found',
  '... and a deal that does not exist give the same answer');
select throws_ok($$select submission_mark_sent(s2, '{}', '{}') from s$$, '42501', 'client not found', 'submission_mark_sent: another agency''s real submission ...');
select throws_ok($$select submission_mark_sent(999999999, '{}', '{}')$$, '42501', 'client not found', '... and one that does not exist give the same answer');
select throws_ok($$select submission_set_status(s2, 'declined', 'credit') from s$$, '42501', 'client not found',
  'submission_set_status: another agency''s real submission ...');
select throws_ok($$select submission_set_status(999999999, 'declined', 'credit')$$, '42501', 'client not found', '... and one that does not exist give the same answer');
reset role;
create temp table o2 as select (select id from offers where basis_amount_cents = 50000000) as unpublished;
grant select on o2 to authenticated;
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select offer_publish(unpublished, null, 'small_provider') from o2$$, '42501', 'client not found', 'offer_publish: another agency''s real offer ...');
select throws_ok($$select offer_publish(999999999, null, 'small_provider')$$, '42501', 'client not found', '... and one that does not exist give the same answer');

-- ---------------------------------------------------------------- a client or agency delete still takes everything (I1)
reset role;
-- The requests' own client and link foreign keys are made again (rolled back with the file), so their cascades run after the stips'
-- cascade: then the stip guard meets an answered request during a client or agency delete, and must let it through (R3). In the
-- migrations' order the requests go first and the guard never sees one.
alter table document_requests drop constraint document_requests_client_id_fkey,
  add constraint document_requests_client_id_fkey foreign key (client_id) references clients (id) on delete cascade;
alter table document_requests drop constraint document_requests_client_id_link_id_fkey,
  add constraint document_requests_client_id_link_id_fkey foreign key (client_id, link_id) references document_links (client_id, id) on delete cascade;
insert into clients (agency_id, name, pack_key, created_at) select id, 'B', 'funding', now() - interval '1 day' from agencies where name = 'agency-1';
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into contacts (client_id, first_name) select id, 'cB' from clients where name = 'B';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'B';
insert into pipeline_stages (client_id, pipeline_id, key, name)
  select p.client_id, p.id, 'matching', 'Matching' from pipelines p join clients cl on cl.id = p.client_id where cl.name = 'B';
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, c.id, 'deal_b'
  from pipelines p join clients cl on cl.id = p.client_id and cl.name = 'B' join pipeline_stages s on s.pipeline_id = p.id join contacts c on c.client_id = cl.id;
insert into lenders (client_id, name, class) select id, 'Lender B (Demo)', 'term' from clients where name = 'B';
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at)
  select o.client_id, o.id, l.id, 'Term loan', '{}', 'submitted', now()
  from opportunities o join lenders l on l.client_id = o.client_id join clients cl on cl.id = o.client_id where cl.name in ('B', 'C');
insert into offers (client_id, submission_id, opportunity_id, published_at, no_disclosure_reason)
  select u.client_id, u.id, u.opportunity_id, now(), 'small_provider' from submissions u join clients cl on cl.id = u.client_id where cl.name in ('B', 'C');
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('cascade-' || o.id, 'UTF8')), now() + interval '14 days'
  from opportunities o join clients cl on cl.id = o.client_id where cl.name in ('B', 'C');
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, 'business_document', 'business-document-1.pdf', 'application/pdf', 1, 'stored', 'link', '2026-10-01',
         o.client_id || '/' || gen_random_uuid()
  from opportunities o join clients cl on cl.id = o.client_id where cl.name in ('B', 'C');
insert into submission_stips (client_id, submission_id, title)
  select u.client_id, u.id, 'Voided check' from submissions u join clients cl on cl.id = u.client_id where cl.name in ('B', 'C');
insert into document_requests (client_id, link_id, kind, position, title, class, stip_id, status, received_at, vault_document_id)
  select t.client_id, l.id, 'stip', 1, 'Voided check', 'business_document', t.id, 'received', now(), d.id
  from submission_stips t
  join submissions u on u.id = t.submission_id
  join document_links l on l.opportunity_id = u.opportunity_id
  join vault_documents d on d.opportunity_id = u.opportunity_id and d.class = 'business_document'
  join clients cl on cl.id = t.client_id
  where cl.name in ('B', 'C');
select lives_ok($$delete from clients where name = 'B'$$, 'a client delete still takes its deals, submissions and published offers');
select lives_ok($$delete from agencies where name = 'agency-2'$$, 'an agency delete does too');
select is((select count(*) from submissions where client_id not in (select id from clients))
          + (select count(*) from offers where client_id not in (select id from clients)), 0::bigint, 'nothing of theirs is left');
select is((select count(*) from submission_stips where title = 'Voided check'), 0::bigint,
  'their stips go too, answered ones included: the stip guard lets a client or agency delete through');

-- ---------------------------------------------------------------- Task 25: stips to the link, offers on it, the client's choice
-- (rulings FR47, FR48; carries 3 to 6). Fixtures, as the superuser: deal_t25 of A (contact ca, no link) with a submission to L1 at Offer,
-- a stored lender disclosure with its wrapped key, and three unpublished offers ($40,000 for the disclosure, $41,000 for a reason, $42,000
-- left unpublished); deal_nocontact with no contact; deal_rem (a link comes below) and deal_new (no link), each with a submission at
-- Offer and stips. Client D, also of agency 1, has a published offer.
reset role;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select o.client_id, o.pipeline_id, o.stage_id, case when v.n = 'deal_nocontact' then null else o.contact_id end, v.n, '{"state": "CA", "product": "Term loan"}'
  from opportunities o, (values ('deal_t25'), ('deal_nocontact'), ('deal_rem'), ('deal_new')) v (n)
  where o.id = (select deal from fx);
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at)
  select o.client_id, o.id, (select l1 from fx), 'Term loan', '{}', 'offer', now() from opportunities o where o.name in ('deal_t25', 'deal_nocontact', 'deal_rem', 'deal_new');
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select client_id, id, 'lender_disclosure', f, 'application/pdf', 1, 'stored', 'staff', '2026-10-01', client_id || '/' || gen_random_uuid()
  from opportunities, unnest(array['lender-disclosure-1.pdf', 'lender-disclosure-2.pdf']) f where name = 'deal_t25';
-- the data keys of deal_t25's disclosure and of deal's (the other deal's published offer), so only the deal tells them apart
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  select d.client_id, d.id, '\x0102'::bytea, 'v1' from vault_documents d join opportunities o on o.id = d.opportunity_id
  where o.name = 'deal_t25' or d.id = (select disclosure from fx);
insert into offers (client_id, submission_id, opportunity_id, amount_cents, net_disbursed_cents, total_repayment_cents)
  select u.client_id, u.id, u.opportunity_id, v.amount, 3800000, 4800000
  from submissions u join opportunities o on o.id = u.opportunity_id, (values (4000000), (4100000), (4200000), (4500000), (4800000), (4810000)) v (amount)
  where o.name = 'deal_t25';
-- the unpublished one names the disclosure (as the superuser): only its publication is missing
update offers set disclosure_document_id = (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id
                                            where o.name = 'deal_t25' and d.file_name = 'lender-disclosure-1.pdf')
where amount_cents = 4200000;
-- fix round 1 (as the superuser): an offer published with the first disclosure that expired yesterday in the client's time zone (M8), and
-- one published with a reason that expires today (still open)
update offers set published_at = now(), disclosure_sent_at = now(), expires_on = (now() at time zone 'America/Chicago')::date - 1,
                  disclosure_document_id = (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id
                                            where o.name = 'deal_t25' and d.file_name = 'lender-disclosure-1.pdf')
where amount_cents = 4800000;
update offers set published_at = now(), no_disclosure_reason = 'small_provider', expires_on = (now() at time zone 'America/Chicago')::date
where amount_cents = 4810000;
-- I1: a declined and a withdrawn submission on deal_t25, each with an offer published with the first disclosure, one not published, and
-- (the declined one) a stip
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, decline_code, submitted_at)
  select o.client_id, o.id, (select l2 from fx), 'Term loan', '{}', v.status, v.code, now()
  from opportunities o, (values ('declined', 'credit'), ('withdrawn', null)) v (status, code) where o.name = 'deal_t25';
insert into offers (client_id, submission_id, opportunity_id, amount_cents, published_at, disclosure_document_id, disclosure_sent_at)
  select u.client_id, u.id, u.opportunity_id, case u.status when 'declined' then 4600000 else 4700000 end, now(), d.id, now()
  from submissions u join vault_documents d on d.opportunity_id = u.opportunity_id and d.file_name = 'lender-disclosure-1.pdf'
  where u.opportunity_id = (select id from opportunities where name = 'deal_t25') and u.status in ('declined', 'withdrawn');
insert into offers (client_id, submission_id, opportunity_id, amount_cents)
  select u.client_id, u.id, u.opportunity_id, case u.status when 'declined' then 4610000 else 4710000 end
  from submissions u where u.opportunity_id = (select id from opportunities where name = 'deal_t25') and u.status in ('declined', 'withdrawn');
insert into submission_stips (client_id, submission_id, title)
  select u.client_id, u.id, v.t from submissions u join opportunities o on o.id = u.opportunity_id,
    (values ('declined', 'Stip declined'), ('offer', 'Stip t25')) v (st, t)
  where o.name = 'deal_t25' and u.status = v.st;
insert into offers (client_id, submission_id, opportunity_id, amount_cents)
  select u.client_id, u.id, u.opportunity_id, 4300000 from submissions u join opportunities o on o.id = u.opportunity_id where o.name = 'deal_nocontact';
insert into submission_stips (client_id, submission_id, title)
  select u.client_id, u.id, v.t from submissions u join opportunities o on o.id = u.opportunity_id, (values ('Stip one'), ('Stip two')) v (t) where o.name = 'deal_rem';
insert into submission_stips (client_id, submission_id, title)
  select u.client_id, u.id, 'Stip new' from submissions u join opportunities o on o.id = u.opportunity_id where o.name = 'deal_new';
insert into clients (agency_id, name, pack_key, created_at) select id, 'D', 'funding', now() - interval '1 day' from agencies where name = 'agency-1';
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into contacts (client_id, first_name) select id, 'cD' from clients where name = 'D';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'D';
insert into pipeline_stages (client_id, pipeline_id, key, name)
  select p.client_id, p.id, 'matching', 'Matching' from pipelines p join clients c on c.id = p.client_id where c.name = 'D';
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'deal_d'
  from pipelines p join clients c on c.id = p.client_id and c.name = 'D' join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = c.id;
insert into lenders (client_id, name, class) select id, 'Lender D (Demo)', 'term' from clients where name = 'D';
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at)
  select o.client_id, o.id, l.id, 'Term loan', '{}', 'offer', now() from opportunities o join lenders l on l.client_id = o.client_id where o.name = 'deal_d';
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select client_id, id, 'lender_disclosure', 'lender-disclosure-1.pdf', 'application/pdf', 1, 'stored', 'staff', '2026-10-01', client_id || '/' || gen_random_uuid()
  from opportunities where name = 'deal_d';
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  select d.client_id, d.id, '\x0102'::bytea, 'v1' from vault_documents d join opportunities o on o.id = d.opportunity_id where o.name = 'deal_d';
insert into offers (client_id, submission_id, opportunity_id, amount_cents, published_at, disclosure_document_id, disclosure_sent_at)
  select u.client_id, u.id, u.opportunity_id, 4400000, now(), d.id, now()
  from submissions u join vault_documents d on d.opportunity_id = u.opportunity_id
  where u.opportunity_id = (select id from opportunities where name = 'deal_d');
-- fix round 2, N2: client D's time zone is one whose date differs from UTC's at this very moment: UTC+14 from 10:00 UTC, else UTC-11 (no
-- daylight saving in either). D gets a link and two published offers: one that expired yesterday in D's zone and one that expires on D's
-- today. At any hour exactly one of them is on the other side of UTC's date, so reading UTC's date in place of D's changes an answer.
update clients set timezone = case when extract(hour from now() at time zone 'UTC') >= 10 then 'Pacific/Kiritimati' else 'Pacific/Pago_Pago' end
where name = 'D';
insert into offers (client_id, submission_id, opportunity_id, amount_cents, published_at, disclosure_document_id, disclosure_sent_at, expires_on)
  select u.client_id, u.id, u.opportunity_id, v.amount, now(), d.id, now(), (now() at time zone c.timezone)::date + v.days
  from submissions u
  join vault_documents d on d.opportunity_id = u.opportunity_id
  join clients c on c.id = u.client_id,
  (values (4910000, -1), (4920000, 0)) v (amount, days)
  where u.opportunity_id = (select id from opportunities where name = 'deal_d');
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('t25-d', 'UTF8')), now() + interval '14 days' from opportunities o where o.name = 'deal_d';

create temp table t as
select
  (select id from opportunities where name = 'deal_t25') as deal,
  (select id from opportunities where name = 'deal_rem') as deal_rem,
  (select id from opportunities where name = 'deal_new') as deal_new,
  (select id from submissions where opportunity_id = (select id from opportunities where name = 'deal_t25') and status = 'offer') as sub,
  (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id where o.name = 'deal_t25' and d.file_name = 'lender-disclosure-1.pdf') as disclosure,
  (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id where o.name = 'deal_t25' and d.file_name = 'lender-disclosure-2.pdf') as disclosure2,
  (select d.storage_path from vault_documents d join opportunities o on o.id = d.opportunity_id where o.name = 'deal_t25' and d.file_name = 'lender-disclosure-1.pdf') as path,
  (select id from offers where amount_cents = 4500000) as offer_b,
  (select id from offers where amount_cents = 4800000) as expired,
  (select id from offers where amount_cents = 4810000) as expires_today,
  (select id from offers where amount_cents = 4600000) as declined_offer,
  (select id from offers where amount_cents = 4610000) as declined_draft,
  (select id from offers where amount_cents = 4700000) as withdrawn_offer,
  (select id from offers where amount_cents = 4710000) as withdrawn_draft,
  (select id from submission_stips where title = 'Stip declined') as stip_declined,
  (select id from submission_stips where title = 'Stip t25') as stip_t25,
  (select id from clients where name = 'D') as d,
  sha256(convert_to('t25-d', 'UTF8')) as d_token,
  (select id from offers where amount_cents = 4910000) as d_expired,
  (select id from offers where amount_cents = 4920000) as d_today,
  sha256(convert_to('t25-revoked', 'UTF8')) as revoked,
  sha256(convert_to('t25-expired', 'UTF8')) as expired_link,
  (select id from offers where amount_cents = 4000000) as with_disclosure,
  (select id from offers where amount_cents = 4100000) as with_reason,
  (select id from offers where amount_cents = 4200000) as unpublished,
  (select id from offers where amount_cents = 4300000) as no_contact,
  (select id from offers where amount_cents = 4400000) as other_client,
  (select offer from o) as other_deal,
  (select id from submission_stips where title = 'Stip one') as stip1,
  (select id from submission_stips where title = 'Stip two') as stip2,
  (select id from submission_stips where title = 'Stip new') as stip_new,
  sha256(convert_to('t25-link', 'UTF8')) as token;
grant select on t to authenticated, service_role;
grant select on fx to service_role;

-- carry 3: publishing makes the deal's link when none is open, on the caller's token, and says so
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select pg_temp.issued(offer_publish(with_disclosure, disclosure, null, now() + interval '14 days'), token) from t), true,
  'with no open link on the deal, publishing makes one and says so (carry 3); the server issues its token');
select is((select count(*) || ':' || bool_and(l.created_by = '11111111-1111-1111-1111-111111111111' and l.contact_id = (select ca from fx)
                                                  and l.reminder_task_id is null and l.token_hash = (select token from t))
           from document_links l where l.opportunity_id = (select deal from t)), '1:true',
  'the new link is the caller''s, for the deal''s contact, with no reminder: it asks for no document');
select is((select r.kind || ':' || r.position from document_requests r where r.offer_id = (select with_disclosure from t)), 'offer:1',
  'the offer is the new link''s first request');
select is((select offer_publish(with_reason, null, null, now() + interval '14 days') is not null from t), false,
  'with a link open, publishing makes none ...');
select is((select count(*) from document_links where opportunity_id = (select deal from t)), 1::bigint, '... and the deal keeps its one link');
select throws_ok($$select offer_publish(no_contact, null, null, now() + interval '14 days') from t$$, '22023',
  'Add a contact to this deal first: the client sees the offer on a link.', 'a deal with no contact and no open link cannot get one ...');
select is((select published_at from offers where id = (select no_contact from t)), null, '... and its offer stays unpublished');
select is((select offer_publish(offer_b, disclosure2, null, null) is not null from t), false, 'offer B is published with the second disclosure');
select throws_ok($$select offer_publish(declined_draft, null, null, null) from t$$, '22023',
  'This submission was declined or withdrawn: nothing more of it goes to the client.', 'fix round 1, I1: an offer of a declined submission is not published ...');
select throws_ok($$select offer_publish(withdrawn_draft, null, null, null) from t$$, '22023',
  'This submission was declined or withdrawn: nothing more of it goes to the client.', '... nor one of a withdrawn submission');

-- FR47: the client's choice first
select throws_ok($$select submission_set_status(sub, 'accepted', null) from t$$, '22023',
  'Record the client''s choice first: they choose the offer on their link.', 'no client choice yet: the submission cannot be accepted (FR47)');

-- the link (service role): no oracle (carry 5), disclosure first (FR48), once (carry 6). A staff download of the disclosure is on file first.
reset role;
insert into vault_access_log (client_id, user_id, item_kind, item_id, action, reason)
  select a, '11111111-1111-1111-1111-111111111111', 'document', (select disclosure from t), 'download', 'review' from fx;
-- fix round 1, M4: a turned-off link and an expired link of the same deal
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, revoked_at)
  select a, ca, (select deal from t), (select revoked from t), now() + interval '14 days', now() from fx
  union all select a, ca, (select deal from t), (select expired_link from t), now() - interval '1 day', null from fx;
set local request.jwt.claims = '';
set local role service_role;
select throws_ok($$select link_offer_choice(a, token, unpublished, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found', 'an unpublished offer cannot be chosen');
select throws_ok($$select link_offer_choice(a, token, other_deal, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found', 'nor an offer of another deal ...');
select throws_ok($$select link_offer_choice(a, token, other_client, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found', '... nor of another client ...');
select throws_ok($$select link_offer_choice(a, token, 999999999, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found', '... exactly as an offer that does not exist');
select throws_ok($$select link_offer_choice(a, sha256(convert_to('t25-dead', 'UTF8')), with_reason, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found',
  'a token that is not a live link chooses nothing');
select throws_ok($$select link_disclosure_open(a, token, unpublished) from fx, t$$, '22023', 'offer not found', 'an unpublished offer''s disclosure is not opened');
select throws_ok($$select link_disclosure_open(a, token, other_deal) from fx, t$$, '22023', 'offer not found', 'nor another deal''s ...');
select throws_ok($$select link_disclosure_open(a, token, other_client) from fx, t$$, '22023', 'offer not found', '... nor another client''s ...');
select throws_ok($$select link_disclosure_open(a, token, 999999999) from fx, t$$, '22023', 'offer not found', '... exactly as an offer that does not exist');
select throws_ok($$select link_disclosure_open(a, token, with_reason) from fx, t$$, '22023', 'offer not found', 'an offer with no disclosure has none to open');
-- fix round 1, M4: a link turned off, a link expired and a token of no link open nothing and choose nothing, even for a choosable offer
select throws_ok($$select link_offer_choice(a, revoked, with_reason, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found', 'a turned-off link chooses nothing');
select throws_ok($$select link_offer_choice(a, expired_link, with_reason, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found', 'nor an expired link');
select throws_ok($$select link_disclosure_open(a, revoked, with_disclosure) from fx, t$$, '22023', 'offer not found', 'a turned-off link opens nothing');
select throws_ok($$select link_disclosure_open(a, expired_link, with_disclosure) from fx, t$$, '22023', 'offer not found', 'nor an expired link');
select throws_ok($$select link_disclosure_open(a, sha256(convert_to('t25-dead', 'UTF8')), with_disclosure) from fx, t$$, '22023', 'offer not found',
  'nor a token that is not a link');
-- fix round 1, I1: an offer of a declined or withdrawn submission has left the link
select throws_ok($$select link_disclosure_open(a, token, declined_offer) from fx, t$$, '22023', 'offer not found', 'I1: a declined submission''s offer is not opened ...');
select throws_ok($$select link_disclosure_open(a, token, withdrawn_offer) from fx, t$$, '22023', 'offer not found', '... nor a withdrawn one''s');
select throws_ok($$select link_offer_choice(a, token, declined_offer, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found', 'nor is either chosen: declined ...');
select throws_ok($$select link_offer_choice(a, token, withdrawn_offer, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found', '... and withdrawn');
-- fix round 1, M8: an offer past its expiry date in the client's time zone, the same way; one expiring today is still open
select throws_ok($$select link_disclosure_open(a, token, expired) from fx, t$$, '22023', 'offer not found', 'M8: an expired offer''s disclosure is not opened ...');
select throws_ok($$select link_offer_choice(a, token, expired, 'accepted', 'ua') from fx, t$$, '22023', 'offer not found', '... and it is not chosen');
select lives_ok($$select link_offer_choice(a, token, expires_today, 'declined', 'ua') from fx, t$$, 'an offer expiring today is still chosen');
-- fix round 1, M1: reading the key logs nothing; it answers as the open does
select ok((select x ->> 'storage_path' = (select path from t) and x ->> 'wrapped_key' = 'AQI=' and (x ->> 'document_id')::bigint = (select disclosure from t)
           from (select link_disclosure_key(a, token, with_disclosure) as x from fx, t) k),
  'M1: the key of the disclosure is read for the route to open and sign first ...');
select is((select count(*) from vault_access_log where item_id = (select disclosure from t) and user_id is null), 0::bigint,
  '... and reading it logs nothing: only the open, once the client can get the file, counts for FR48');
select throws_ok($$select link_disclosure_key(a, token, unpublished) from fx, t$$, '22023', 'offer not found', 'the key read refuses the same offers, the same way');
-- fix round 2, N2: the client's date decides, whatever UTC's date is at this hour
select isnt((select (now() at time zone c.timezone)::date from clients c where c.name = 'D'), (now() at time zone 'UTC')::date,
  'N2: client D''s date differs from UTC''s right now');
select throws_ok($$select link_disclosure_key(d, d_token, d_expired) from t$$, '22023', 'offer not found',
  'an offer that expired yesterday in the client''s zone is not opened ...');
select lives_ok($$select link_disclosure_key(d, d_token, d_today) from t$$, '... and one expiring on the client''s today is');
select lives_ok($$select link_disclosure_open(d, d_token, d_today) from t$$, 'the client opens it');
select throws_ok($$select link_offer_choice(d, d_token, d_expired, 'declined', 'ua') from t$$, '22023', 'offer not found',
  'the expired one is not chosen ...');
select lives_ok($$select link_offer_choice(d, d_token, d_today, 'declined', 'ua') from t$$, '... and the one expiring on the client''s today is');
select lives_ok($$select link_offer_choice(a, token, offer_b, 'declined', 'ua') from fx, t$$,
  'EN661 m-7 (revision 1.5, EN642): an offer whose attached disclosure the client never opened is chosen all the same');
select ok((select x ->> 'storage_path' = (select path from t) and x ->> 'wrapped_key' = 'AQI=' and x ->> 'kek_version' = 'v1'
                  and (x ->> 'document_id')::bigint = (select disclosure from t) and x ->> 'class' = 'lender_disclosure'
           from (select link_disclosure_open(a, token, with_disclosure) as x from fx, t) opened),
  'the link opens the disclosure: its path, wrapped key, key version, id and class');
select is((select action from vault_access_log order by id desc limit 1), 'download', 'opening the disclosure through the link is logged');
select is((select coalesce(user_id::text, 'no user') || ':' || item_id from vault_access_log order by id desc limit 1),
  'no user:' || (select disclosure from t), '... with no user, for the disclosure');
select is((select client_choice from offers where id = (select offer_b from t)), 'declined',
  '... and its choice is recorded; opening offer A''s disclosure changed nothing for B');
select throws_ok($$select link_offer_choice(a, token, with_disclosure, 'maybe', 'ua') from fx, t$$, '22023', null, 'a choice is accepted or declined');
select lives_ok($$select link_offer_choice(a, token, with_disclosure, 'accepted', repeat('u', 400)) from fx, t$$, 'the client chooses a published offer');
select is((select client_choice || ':' || (chosen_at = now()) || ':' || char_length(chosen_user_agent) from offers where id = (select with_disclosure from t)),
  'accepted:true:300', 'the choice is recorded with its time and the browser, cut to 300 characters (carry 6)');
select throws_ok($$select link_offer_choice(a, token, with_disclosure, 'declined', 'ua') from fx, t$$, '22023', null, 'a choice is recorded once');
select lives_ok($$select link_offer_choice(a, token, with_reason, 'declined', null) from fx, t$$, 'an offer with no disclosure is chosen without one');
select is((select status from submissions where id = (select sub from t)), 'offer',
  'the client''s choice leaves the submission as it was: acceptance happens with the lender (FR47)');
-- final review M1: a link sees only its own contact's offers. Client D's third published offer (4400000) shares the disclosure the client
-- opened above, so the link could choose it; once deal_d belongs to another contact, the old contact's link opens and chooses nothing, with
-- the answer of an offer that does not exist. deal_d gets its contact back afterwards.
select lives_ok($$select link_disclosure_key(d, d_token, other_client) from t$$, 'M1: while deal_d is the link contact''s, its offer opens');
reset role;
insert into contacts (client_id, first_name) select id, 'cD2' from clients where name = 'D';
update opportunities set contact_id = (select id from contacts where first_name = 'cD2') where name = 'deal_d';
set local role service_role;
select throws_ok($$select link_disclosure_key(d, d_token, other_client) from t$$, '22023', 'offer not found',
  'M1: once deal_d belongs to another contact, the old link reads no disclosure key ...');
select throws_ok($$select link_disclosure_open(d, d_token, other_client) from t$$, '22023', 'offer not found', '... opens no disclosure ...');
select throws_ok($$select link_offer_choice(d, d_token, other_client, 'accepted', 'ua') from t$$, '22023', 'offer not found',
  '... and chooses no offer, answering as for an offer that does not exist');
reset role;
select is((select client_choice from offers where id = (select other_client from t)), null, 'M1: the offer stays unchosen');
update opportunities set contact_id = (select id from contacts where first_name = 'cD') where name = 'deal_d';

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select submission_set_status(sub, 'accepted', null) from t$$, 'with the client''s choice on the link, the submission is accepted (FR47)');

-- stips asked of the client; carry 4: the link's reminder follows a stip request added or deleted
select lives_ok($$select document_link_create(a, ca, deal_rem, now() + interval '14 days',
  '[{"kind": "document", "title": "Bank statements", "class": "bank_statement"}]', now() + interval '2 days') from fx, t$$,
  'a link on deal_rem asks for one document, with its reminder');
reset role;
create temp table rem as select l.id as link, l.reminder_task_id as task from document_links l where l.opportunity_id = (select deal_rem from t);
grant select on rem to authenticated;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select stip_ask_client(stip1, null, null) is not null from t), false, 'asking for a stip uses the deal''s open link');
select is((select r.kind || ':' || r.position || ':' || r.title || ':' || r.class || ':' || (r.link_id = (select link from rem))
           from document_requests r where r.stip_id = (select stip1 from t)), 'stip:2:Stip one:business_document:true',
  'the stip is the link''s next request, with its title');
select is((select status from submission_stips where id = (select stip1 from t)), 'asked_of_client', '... and is marked asked of the client');
select is((select title from tasks where id = (select task from rem)), 'Documents still missing: 2 of 2', 'the link''s reminder counts the added stip');
select throws_ok($$select stip_ask_client(stip1, null, null) from t$$, '22023', 'This condition was already asked of the client.', 'a stip is asked once');
select lives_ok($$delete from submission_stips where id = (select stip1 from t)$$, 'a stip only asked is deleted, with its request');
select is((select title from tasks where id = (select task from rem)), 'Documents still missing: 1 of 1', 'the reminder counts the deleted stip out');
reset role;
update document_requests set status = 'received', received_at = now() where link_id = (select link from rem);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select title || ':' || (done_at is not null) from tasks where id = (select task from rem)), 'Documents still missing: 0 of 1:true',
  'with everything received the reminder is done');
select is((select stip_ask_client(stip2, null, null) is not null from t), false, 'another stip asked on the same link ...');
select is((select title || ':' || (done_at is null) from tasks where id = (select task from rem)), 'Documents still missing: 1 of 2:true',
  '... opens the reminder again');
reset role;
update document_requests set status = 'received', received_at = now() where stip_id = (select stip2 from t);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select status from submission_stips where id = (select stip2 from t)), 'received', 'the client''s file for a stip marks the stip received');

-- fix round 1, M2: a stip asked on a link with no reminder (deal_t25's, made by publishing) gets one, counting what the link asks for
select is((select stip_ask_client(stip_t25, null, '2026-12-02 17:00+00') is not null from t), false, 'M2: a stip asked on the link publishing made ...');
select is((select k.title || ':' || (k.due_at = '2026-12-02 17:00+00')
           from document_links l join tasks k on k.id = l.reminder_task_id
           where l.opportunity_id = (select deal from t) and l.revoked_at is null and l.expires_at > now()), 'Documents still missing: 1 of 1:true',
  '... gives that link its reminder, due when given');
select throws_ok($$select stip_ask_client(stip_declined, null, null) from t$$, '22023', 'This submission was declined or withdrawn: nothing more of it goes to the client.',
  'I1: a stip of a declined submission is not asked of the client');

-- a stip with no open link: a new link (its token issued by the server, EN153), with its reminder
select is((select pg_temp.issued(stip_ask_client(stip_new, now() + interval '14 days', '2026-12-01 17:00+00'), sha256(convert_to('t25-stip', 'UTF8'))) from t), true,
  'with no open link, asking for a stip makes one, and says so');
select is((select (l.token_hash = sha256(convert_to('t25-stip', 'UTF8'))) || ':' || r.position || ':' || k.title || ':' || (k.due_at = '2026-12-01 17:00+00')
           from document_links l join document_requests r on r.link_id = l.id join tasks k on k.id = l.reminder_task_id
           where l.opportunity_id = (select deal_new from t)), 'true:1:Documents still missing: 1 of 1:true',
  'the new link asks for the stip first, and its reminder is due when given');

-- no oracle: another agency's member gets the same answer for a real stip and one that does not exist
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select stip_ask_client(stip2, null, null) from t$$, '42501', 'stip not found', 'stip_ask_client: another agency''s real stip ...');
select throws_ok($$select stip_ask_client(999999999, null, null)$$, '42501', 'stip not found', '... and one that does not exist give the same answer');
reset role;

-- Task 36, item 6: a deal's link is its current contact's. deal_d has cD's live link (d_token); once the deal belongs to cD2, an offer
-- published goes on a new link for cD2, and once it belongs to cD3, a stip asked goes on a new link for cD3; cD's link gets neither.
insert into contacts (client_id, first_name) select id, 'cD3' from clients where name = 'D';
insert into offers (client_id, submission_id, opportunity_id, amount_cents)
  select u.client_id, u.id, u.opportunity_id, 4930000 from submissions u join opportunities o on o.id = u.opportunity_id where o.name = 'deal_d';
insert into submission_stips (client_id, submission_id, title)
  select u.client_id, u.id, 'Stip D' from submissions u join opportunities o on o.id = u.opportunity_id where o.name = 'deal_d';
update opportunities set contact_id = (select id from contacts where first_name = 'cD2') where name = 'deal_d';
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select pg_temp.issued(offer_publish(o.id, null, null, now() + interval '14 days'), sha256(convert_to('t36-offer', 'UTF8'))) from offers o
           where o.amount_cents = 4930000), true,
  'item 6: after the deal''s contact changes, publishing an offer makes a new link instead of using the old contact''s ...');
select is((select (l.contact_id = (select id from contacts where first_name = 'cD2')) || ':' || (l.token_hash = sha256(convert_to('t36-offer', 'UTF8')))
           from document_requests r join document_links l on l.id = r.link_id join offers o on o.id = r.offer_id where o.amount_cents = 4930000),
  'true:true', '... and the offer is on the current contact''s new link');
reset role;
update opportunities set contact_id = (select id from contacts where first_name = 'cD3') where name = 'deal_d';
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select pg_temp.issued(stip_ask_client(s.id, now() + interval '14 days', now() + interval '2 days'), sha256(convert_to('t36-stip', 'UTF8'))) from submission_stips s
           where s.title = 'Stip D'), true,
  'item 6: after it changes again, asking for a stip makes a new link too ...');
select is((select (l.contact_id = (select id from contacts where first_name = 'cD3')) || ':' || (l.token_hash = sha256(convert_to('t36-stip', 'UTF8')))
                  || ':' || (select count(*) from document_requests x join document_links k on k.id = x.link_id where k.token_hash = (select d_token from t))
           from document_requests r join document_links l on l.id = r.link_id join submission_stips s on s.id = r.stip_id where s.title = 'Stip D'),
  'true:true:0', '... the stip is on the current contact''s new link, and the first contact''s live link got nothing');
reset role;

select * from finish();
rollback;
