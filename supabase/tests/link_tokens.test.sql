begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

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

-- Task 84c (Ruling EN153): only the server issues the tokens of document, offer and stip links. A member makes the link (every existing
-- check); its stored hash is one nobody holds; the service role then sets the hash of a token only the server saw
-- (document_link_issue_token). Fixtures (superuser; rolled back at the end): agency 1 has client A (funding, back-dated a day) with
-- contact cA and three deals (doc, offer, stip), a lender, a submission at Offer on the offer and stip deals, an offer and a stip.
-- Agency 2 has client C. M = owner of agency 1.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner'
  from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '22222222-2222-2222-2222-222222222222')) v (n, u) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.n, 'funding', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'decisions_in', 'Decisions in' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, c.id, v.n
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts c on c.client_id = p.client_id,
       (values ('doc'), ('offer'), ('stip')) v (n);
insert into lenders (client_id, name, class, status) select id, 'Example Capital (Demo)', 'term', 'active' from clients where name = 'A';
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at)
  select o.client_id, o.id, l.id, 'Term loan', '{}', 'offer', now()
  from opportunities o join lenders l on l.client_id = o.client_id where o.name in ('offer', 'stip');
insert into offers (client_id, submission_id, opportunity_id, amount_cents)
  select s.client_id, s.id, s.opportunity_id, 1000000 from submissions s join opportunities o on o.id = s.opportunity_id where o.name = 'offer';
insert into submission_stips (client_id, submission_id, title)
  select s.client_id, s.id, 'Voided check' from submissions s join opportunities o on o.id = s.opportunity_id where o.name = 'stip';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'cA') as ca,
  (select id from opportunities where name = 'doc') as deal,
  (select id from offers) as offer,
  (select id from submission_stips) as stip;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- one signature each, no member path to a token hash

select is(to_regprocedure('public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz)'), null,
  'document_link_create no longer takes a token hash');
select is(to_regprocedure('public.offer_publish(bigint, bigint, text, bytea, timestamptz)'), null, 'offer_publish no longer takes a token hash');
select is(to_regprocedure('public.stip_ask_client(bigint, bytea, timestamptz, timestamptz)'), null, 'stip_ask_client no longer takes a token hash');
select is((select string_agg(p.proname || ':' || n, ',' order by p.proname)
           from (select p.proname, count(*) n from pg_proc p where p.pronamespace = 'public'::regnamespace
                   and p.proname in ('document_link_create', 'offer_publish', 'stip_ask_client', 'document_link_issue_token')
                 group by p.proname) p),
  'document_link_create:1,document_link_issue_token:1,offer_publish:1,stip_ask_client:1', 'one signature of each, no overloads');
select is((select string_agg(p.oid::regprocedure::text, ', ')
           from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proargnames && array['p_token_hash']
             and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))),
  null, 'no function a member or anyone can call takes a token hash');
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.document_link_issue_token(bigint, bigint, bytea, timestamptz)', 'execute'), ',')
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  'anon:false,authenticated:false,service_role:true', 'document_link_issue_token is the service role''s only');
select is((select p.prosecdef::text || ':' || array_to_string(p.proconfig, ',') from pg_proc p
           where p.oid = 'public.document_link_issue_token(bigint, bigint, bytea, timestamptz)'::regprocedure),
  'true:search_path=""', 'document_link_issue_token is a definer with an empty search_path');

-- ---------------------------------------------------------------- a member makes each kind of link; none holds a known token

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
create temp table made (kind text, link_id bigint);
grant all on made to authenticated, service_role;
select lives_ok($$insert into made select 'doc', document_link_create(a, ca, deal, now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$, 'a member makes a document link as before');
select lives_ok($$insert into made select 'offer', offer_publish(offer, null, 'small_provider', now() + interval '14 days') from fx$$,
  'a member publishes an offer onto a new link as before');
select lives_ok($$insert into made select 'stip', stip_ask_client(stip, now() + interval '14 days', now() + interval '2 days') from fx$$,
  'a member asks for a stip onto a new link as before');
select is((select string_agg(m.kind || ':' || (m.link_id is not null) || ':' || octet_length(l.token_hash), ',' order by m.kind)
           from made m left join document_links l on l.id = m.link_id),
  'doc:true:32,offer:true:32,stip:true:32', 'each returns its new link, whose stored hash is 32 bytes');
select is((select count(distinct l.token_hash) from made m join document_links l on l.id = m.link_id), 3::bigint, 'each link has its own hash');
select is((select string_agg(r.kind, ',' order by r.kind) from made m join document_requests r on r.link_id = m.link_id where m.kind <> 'doc'),
  'offer,stip', 'the offer and the stip are on their links');

-- a member's own hash, written straight to the table, is never stored
select lives_ok($$insert into document_links (client_id, contact_id, token_hash, expires_at, created_by)
  select a, ca, sha256('mine'::bytea), now() + interval '14 days', '11111111-1111-1111-1111-111111111111' from fx$$,
  'a member may still insert a link row (row-level security as before) ...');
select is((select count(*) from document_links where token_hash = sha256('mine'::bytea)), 0::bigint, '... but not with a hash of their choosing');

-- a member can neither change a hash nor issue one
select throws_ok($$update document_links set token_hash = sha256('mine2'::bytea) where id = (select link_id from made where kind = 'doc')$$,
  '42501', null, 'a member cannot change a link''s hash');
do $$ begin perform set_config('trifecta.link_token', (select link_id from made where kind = 'doc')::text, true); end $$;
select throws_ok($$update document_links set token_hash = sha256('mine3'::bytea) where id = (select link_id from made where kind = 'doc')$$,
  '42501', null, '... not even with the issue marker set');
select throws_ok($$select document_link_issue_token(a, m.link_id, sha256('mine4'::bytea), now() + interval '14 days') from fx, made m where m.kind = 'doc'$$,
  '42501', null, 'a member cannot issue a token');
select is((select count(*) from document_links where token_hash in (sha256('mine2'::bytea), sha256('mine3'::bytea), sha256('mine4'::bytea))), 0::bigint,
  'no member-chosen hash is stored');
reset role;

-- ---------------------------------------------------------------- the server issues the token

set local role service_role;
select lives_ok($$select document_link_issue_token(a, m.link_id, sha256(convert_to('srv-' || m.kind, 'UTF8')), now() + interval '14 days') from fx, made m$$,
  'the service role issues each link''s token');
select is((select string_agg(m.kind, ',' order by m.kind) from made m join document_links l on l.id = m.link_id
           where l.token_hash = sha256(convert_to('srv-' || m.kind, 'UTF8'))),
  'doc,offer,stip', 'each link now has the issued hash');
select lives_ok($$select document_link_issue_token(a, m.link_id, sha256('srv-again'::bytea), now() + interval '10 days') from fx, made m where m.kind = 'doc'$$,
  'issuing again ...');
select is((select (token_hash = sha256('srv-again'::bytea))::text || ':' || (expires_at < now() + interval '11 days')::text
           from document_links where id = (select link_id from made where kind = 'doc')),
  'true:true', '... replaces the hash and the expiry: the earlier token stops working');
select throws_ok($$select document_link_issue_token(a, m.link_id, substring(sha256('short'::bytea) from 1 for 31), now() + interval '14 days') from fx, made m where m.kind = 'doc'$$,
  '22023', null, 'a hash is 32 bytes');
select throws_ok($$select document_link_issue_token(a, m.link_id, sha256('past'::bytea), now() - interval '1 minute') from fx, made m where m.kind = 'doc'$$,
  '22023', null, 'a link expires in the future');
select throws_ok($$select document_link_issue_token(a, m.link_id, sha256('long'::bytea), now() + interval '2 years') from fx, made m where m.kind = 'doc'$$,
  '23514', null, 'a link lives at most a year');
select throws_ok($$select document_link_issue_token(c, m.link_id, sha256('other'::bytea), now() + interval '14 days') from fx, made m where m.kind = 'doc'$$,
  '22023', null, 'the link must be the client''s');
update document_links set revoked_at = now() where id = (select link_id from made where kind = 'stip');
select throws_ok($$select document_link_issue_token(a, m.link_id, sha256('off'::bytea), now() + interval '14 days') from fx, made m where m.kind = 'stip'$$,
  '22023', null, 'a turned-off link gets no token');
select throws_ok($$update document_links set token_hash = sha256('raw'::bytea) where id = (select link_id from made where kind = 'offer')$$,
  '42501', null, 'the service role changes a hash only through document_link_issue_token');
reset role;

select * from finish();
rollback;
