begin;
create extension if not exists pgtap with schema extensions;
select plan(109);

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
               ('deal_c', 'bank_statement', 'bank-statement-1.pdf')) v (deal, class, f) on v.deal = o.name;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'cA') as ca,
  (select id from opportunities where name = 'deal') as deal,
  (select id from opportunities where name = 'deal_mo') as deal_mo,
  (select id from opportunities where name = 'deal_sba') as deal_sba,
  (select id from opportunities where name = 'deal_c') as deal_c,
  (select id from lenders where name = 'Example Capital (Demo)') as l1,
  (select id from lenders where name = 'Sample Funding (Demo)') as l2,
  (select id from lenders where name = 'Third Lender (Demo)') as l3,
  (select id from lenders where name = 'Lender C (Demo)') as lc,
  (select a.id from lender_agreements a join lenders l on l.id = a.lender_id where l.name = 'Example Capital (Demo)') as agr,
  (select id from document_links) as link,
  (select d.id from vault_documents d join opportunities o on o.id = d.opportunity_id where o.name = 'deal' and d.class = 'lender_disclosure') as disclosure,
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
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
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
                   'public.offer_publish(bigint, bigint, text)'::regprocedure)
     and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""'] and p.provolatile = 'v'
     and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')),
  5::bigint, 'the five submission functions are volatile security definer, owned by postgres, with an empty search_path, for members only');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['private.lender_class_words(text)', 'private.product_kind(text)', 'private.offers_guard()']) f,
        unnest(array['anon', 'authenticated']) r),
  array[false, false, false, false, false, false], 'no API role executes the private helpers');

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

reset role;
select pg_temp.grant_auth('cp_soft', 'credit_pull', '{"pull_type": "soft"}');
select pg_temp.grant_auth('app_card_b', 'application', (select jsonb_build_object('opportunity_id', deal, 'lender_names', '["Example Capital (Demo)"]'::jsonb,
  'product', 'Business credit card', 'issuer', 'Issuer B') from fx));
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select package_check(deal, l1, 'Business credit card', 'Issuer A') -> 'problems' -> 0 ->> 'code' from fx), 'application',
  'cards need one application authorization per issuer');
select is((select package_check(deal, l1, 'Business credit card', 'Issuer B') -> 'ok' from fx), 'true'::jsonb,
  'the issuer the client authorized counts, and a card deal carries no client fee');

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

reset role;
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
create temp table s as
select
  (select id from submissions where channel = 'portal') as s1,
  (select id from submissions where channel = 'email') as s2;
grant select on s to authenticated;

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
reset role;
update submissions set decided_at = '2026-01-02 10:00+00' where id = (select s2 from s);
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select submission_set_status(s2, 'in_underwriting', null) from s$$, 'a reconsidered file goes back to underwriting');
select is((select coalesce(decline_code, 'none') || ':' || (decided_at = '2026-01-02 10:00+00') from submissions where id = (select s2 from s)), 'none:true',
  'the code goes with the decline, and decided_at keeps the first decision');
select lives_ok($$select submission_package(deal, l1, 'Business credit card', 'Issuer B', 'portal', false) from fx$$, 'a card package for Issuer B');
select throws_ok($$select submission_set_status(id, 'offer', null) from submissions where product = 'Business credit card'$$,
  '22023', null, 'a package not yet sent has no decision');

-- ---------------------------------------------------------------- offers: figures by members, publishing through offer_publish
select lives_ok($$insert into offers (client_id, submission_id, opportunity_id, amount_cents, basis_amount_cents, rate_text, fees_text)
  select a, s1, deal, 30000000, 30000000, '1.25 factor', 'Origination 2%' from fx, s$$, 'a member records an offer''s figures');
select throws_ok($$insert into offers (client_id, submission_id, opportunity_id, amount_cents, published_at) select a, s1, deal, 1, now() from fx, s$$,
  '42501', null, 'a member cannot insert a published offer');
select throws_ok($$update offers set no_disclosure_reason = 'small_provider'$$, '42501', null, 'a member cannot set the disclosure fields directly');
select throws_ok($$update offers set fees_text = 'SSN 123-45-6789'$$, 'CR020', null, 'an offer''s text refuses a sensitive number');

create temp table o as select (select id from offers) as offer;
grant select on o to authenticated;

select throws_ok($$select offer_publish(offer, null, null) from o$$, 'CR023', null, 'an offer needs a disclosure or a reason');
select throws_ok($$select offer_publish(offer, null, 'over_threshold') from o$$, 'CR023', null, 'a $300,000 CA offer is not over the $500,000 threshold');
select throws_ok($$select offer_publish(offer, null, 'no_state_rule') from o$$, 'CR023', null, 'CA has a rule for commercial loans: no_state_rule is refused');
select throws_ok($$select offer_publish(offer, statement, null) from o, fx$$, 'CR023', null, 'a bank statement is not a lender disclosure');
select throws_ok($$select offer_publish(offer, disclosure, 'small_provider') from o, fx$$, '22023', null, 'a disclosure or a reason, not both');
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

-- ---------------------------------------------------------------- staff, and no oracle (C1 pattern)
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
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

select * from finish();
rollback;
