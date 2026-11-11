begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(57);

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

-- Task 84c (Rulings EN153, EN154): only the server issues the tokens of document, offer, stip and proposal links. A member makes the
-- link (every existing check); its stored hash is one nobody holds; the service role then sets the hash of a token only the server saw
-- (document_link_issue_token, proposal_issue_token). A document link the server has not issued (issued_at null) is never the deal's
-- open link that a later offer or stip lands on (EN154). Fixtures (superuser; rolled back at the end): agency 1 has client A (funding,
-- back-dated a day) with contact cA and three deals (doc, offer, stip), a lender, a submission at Offer on the offer and stip deals, an
-- offer, a stip on the stip deal and two more on the offer deal, and an unsent proposal R on the stip deal. Agency 2 has client C.
-- M = owner of agency 1.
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
  select s.client_id, s.id, v.t
  from submissions s join opportunities o on o.id = s.opportunity_id
  join (values ('stip', 'Voided check'), ('offer', 'Stip two'), ('offer', 'Stip three')) v (deal, t) on v.deal = o.name;
insert into proposals (client_id, opportunity_id) select client_id, id from opportunities where name = 'stip';
-- a link the superuser writes is the server's: it counts as issued (the column's default), as every link made before EN154 does
insert into document_links (client_id, contact_id, token_hash, expires_at) select client_id, contact_id, sha256('fixture'::bytea), now() + interval '14 days'
  from opportunities where name = 'doc';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'cA') as ca,
  (select id from opportunities where name = 'doc') as deal,
  (select id from opportunities where name = 'offer') as deal_offer,
  (select id from offers) as offer,
  (select id from submission_stips where title = 'Voided check') as stip,
  (select id from submission_stips where title = 'Stip two') as stip2,
  (select id from submission_stips where title = 'Stip three') as stip3,
  (select id from proposals) as r;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- one signature each, no member path to a token hash

select is(to_regprocedure('public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz)'), null,
  'document_link_create no longer takes a token hash');
select is(to_regprocedure('public.offer_publish(bigint, bigint, text, bytea, timestamptz)'), null, 'offer_publish no longer takes a token hash');
select is(to_regprocedure('public.stip_ask_client(bigint, bytea, timestamptz, timestamptz)'), null, 'stip_ask_client no longer takes a token hash');
select is(to_regprocedure('public.proposal_send(bigint, jsonb, date, bytea)'), null, 'proposal_send no longer takes a token hash (EN154)');
select is((select string_agg(p.proname || ':' || n, ',' order by p.proname)
           from (select p.proname, count(*) n from pg_proc p where p.pronamespace = 'public'::regnamespace
                   and p.proname in ('document_link_create', 'offer_publish', 'stip_ask_client', 'document_link_issue_token', 'proposal_send',
                                     'proposal_issue_token')
                 group by p.proname) p),
  'document_link_create:1,document_link_issue_token:1,offer_publish:1,proposal_issue_token:1,proposal_send:1,stip_ask_client:1',
  'one signature of each, no overloads');
select is((select string_agg(p.oid::regprocedure::text, ', ')
           from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and exists (select 1 from unnest(p.proargnames) n where n like '%token_hash%')
             and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))),
  null, 'no function a member or anyone can call takes a token hash, under any name');
select is((select string_agg(f || ':' || r || ':' || has_function_privilege(r, f, 'execute'), ',' order by f, r)
           from unnest(array['public.document_link_issue_token(bigint, bigint, bytea, timestamptz)', 'public.proposal_issue_token(bigint, bigint, bytea)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  'public.document_link_issue_token(bigint, bigint, bytea, timestamptz):anon:false,public.document_link_issue_token(bigint, bigint, bytea, timestamptz):authenticated:false,'
  || 'public.document_link_issue_token(bigint, bigint, bytea, timestamptz):service_role:true,public.proposal_issue_token(bigint, bigint, bytea):anon:false,'
  || 'public.proposal_issue_token(bigint, bigint, bytea):authenticated:false,public.proposal_issue_token(bigint, bigint, bytea):service_role:true',
  'the issue functions are the service role''s only');
select is((select string_agg(p.proname || ':' || p.prosecdef::text || ':' || array_to_string(p.proconfig, ','), ',' order by p.proname) from pg_proc p
           where p.oid in ('public.document_link_issue_token(bigint, bigint, bytea, timestamptz)'::regprocedure,
                           'public.proposal_issue_token(bigint, bigint, bytea)'::regprocedure)),
  'document_link_issue_token:true:search_path="",proposal_issue_token:true:search_path=""', 'the issue functions are definers with an empty search_path');
select is((select issued_at is not null from document_links where token_hash = sha256('fixture'::bytea)), true,
  'a link the server wrote counts as issued (every link made before EN154 too)');

-- ---------------------------------------------------------------- a member makes each kind of link; none holds a known token

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
create temp table made (kind text, link_id bigint);
grant all on made to authenticated, service_role;
select lives_ok($$insert into made select 'doc', document_link_create(a, ca, deal, now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$, 'a member makes a document link as before');
select lives_ok($$insert into made select 'offer', offer_publish(offer, null, null, now() + interval '14 days') from fx$$,
  'a member publishes an offer onto a new link as before');
select lives_ok($$insert into made select 'stip', stip_ask_client(stip, now() + interval '14 days', now() + interval '2 days') from fx$$,
  'a member asks for a stip onto a new link as before');
select is((select string_agg(m.kind || ':' || (m.link_id is not null) || ':' || octet_length(l.token_hash) || ':' || (l.issued_at is null), ',' order by m.kind)
           from made m left join document_links l on l.id = m.link_id),
  'doc:true:32:true,offer:true:32:true,stip:true:32:true', 'each returns its new link, whose stored hash is 32 bytes, not issued yet');
select is((select count(distinct l.token_hash) from made m join document_links l on l.id = m.link_id), 3::bigint, 'each link has its own hash');
select is((select string_agg(r.kind, ',' order by r.kind) from made m join document_requests r on r.link_id = m.link_id where m.kind <> 'doc'),
  'offer,stip', 'the offer and the stip are on their links');

-- EN154: a link the server has not issued is never the deal's open link once its maker's minute is over (within it, calls at the same
-- moment share it: Task 25's M3). The offer's link is aged two minutes here (the guard keeps created_at, so with triggers off).
reset role;
set local session_replication_role = replica;
update document_links set created_at = now() - interval '2 minutes' where id = (select link_id from made where kind = 'offer');
set local session_replication_role = origin;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$insert into made select 'stip2', stip_ask_client(stip2, now() + interval '14 days', now() + interval '2 days') from fx$$,
  'a stip asked on the offer deal, whose only open link was never issued ...');
select is((select (m.link_id is not null and m.link_id <> o.link_id)::text from made m, made o where m.kind = 'stip2' and o.kind = 'offer'),
  'true', '... goes on a new link, never on the unissued one');
select is((select stip_ask_client(stip3, now() + interval '14 days', now() + interval '2 days') is null from fx), true,
  'a stip asked within the minute after a link was made shares it, as calls at the same moment do (M3)');

-- a member's own hash, written straight to the table, is never stored
select lives_ok($$insert into document_links (client_id, contact_id, token_hash, expires_at, created_by, issued_at)
  select a, ca, sha256('mine'::bytea), now() + interval '14 days', '11111111-1111-1111-1111-111111111111', now() from fx$$,
  'a member may still insert a link row (row-level security as before) ...');
select is((select count(*) from document_links where token_hash = sha256('mine'::bytea) or (created_by is not null and issued_at is not null)), 0::bigint,
  '... but not with a hash of their choosing, nor as issued');

-- a member can neither change a hash nor issue one
select throws_ok($$update document_links set token_hash = sha256('mine2'::bytea) where id = (select link_id from made where kind = 'doc')$$,
  '42501', null, 'a member cannot change a link''s hash');
do $$ begin perform set_config('trifecta.link_token', (select link_id from made where kind = 'doc')::text, true); end $$;
select throws_ok($$update document_links set token_hash = sha256('mine3'::bytea) where id = (select link_id from made where kind = 'doc')$$,
  '42501', null, '... not even with the issue marker set');
select throws_ok($$update document_links set issued_at = now() where id = (select link_id from made where kind = 'doc')$$,
  '42501', null, 'a member cannot mark a link issued');
select throws_ok($$select document_link_issue_token(a, m.link_id, sha256('mine4'::bytea), now() + interval '14 days') from fx, made m where m.kind = 'doc'$$,
  '42501', null, 'a member cannot issue a token');
select is((select count(*) from document_links where token_hash in (sha256('mine2'::bytea), sha256('mine3'::bytea), sha256('mine4'::bytea))), 0::bigint,
  'no member-chosen hash is stored');
reset role;

-- ---------------------------------------------------------------- the server issues the token

set local role service_role;
select lives_ok($$select document_link_issue_token(a, m.link_id, sha256(convert_to('srv-' || m.kind, 'UTF8')), now() + interval '14 days') from fx, made m$$,
  'the service role issues each link''s token');
select is((select string_agg(m.kind || ':' || (l.issued_at is not null), ',' order by m.kind) from made m join document_links l on l.id = m.link_id
           where l.token_hash = sha256(convert_to('srv-' || m.kind, 'UTF8'))),
  'doc:true,offer:true,stip:true,stip2:true', 'each link now has the issued hash and is issued');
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
update document_links set expires_at = now() - interval '1 minute' where id = (select link_id from made where kind = 'doc');
select throws_ok($$select document_link_issue_token(a, m.link_id, sha256('revived'::bytea), now() + interval '14 days') from fx, made m where m.kind = 'doc'$$,
  '22023', null, 'M1: an expired link is not revived');
select throws_ok($$update document_links set token_hash = sha256('raw'::bytea) where id = (select link_id from made where kind = 'offer')$$,
  '42501', null, 'the service role changes a hash only through document_link_issue_token');
reset role;

-- once issued, an aged link is the deal's open link again
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select r.link_id = (select link_id from made where kind = 'stip2') from document_requests r where r.stip_id = (select stip3 from fx)), true,
  'the stip asked within the minute is on the newest link');
reset role;
set local session_replication_role = replica;
update document_links set created_at = now() - interval '2 minutes' where id = (select link_id from made where kind = 'stip2');
update submission_stips set status = 'requested' where id = (select stip3 from fx);
delete from document_requests where stip_id = (select stip3 from fx);
set local session_replication_role = origin;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select stip_ask_client(stip3, now() + interval '14 days', now() + interval '2 days') is null from fx), true,
  'after the minute, an issued link is still the deal''s open link (no new link)');

-- ---------------------------------------------------------------- proposal links (EN154)

create temp table prop (kind text, id bigint);
grant all on prop to authenticated, service_role;
select lives_ok($$with p as (insert into proposals (client_id, opportunity_id, created_by, link_token_hash)
                             select a, deal, '11111111-1111-1111-1111-111111111111', sha256('pmine'::bytea) from fx returning id)
                  insert into prop select 'mine', id from p$$, 'an owner inserts a proposal naming a hash ...');
select is((select count(*) from proposals where link_token_hash = sha256('pmine'::bytea)), 0::bigint, '... which is never stored');
select lives_ok($$with p as (insert into proposals (client_id, opportunity_id, created_by) select a, deal_offer, '11111111-1111-1111-1111-111111111111' from fx returning id)
                  insert into prop select 'q', id from p$$, 'an owner makes a proposal as before');
select is((select proposal_send(id, '{"mode": "proposal"}', current_date + 30) from prop where kind = 'q'), '{"version": 1, "new_link": true}'::jsonb,
  'the first send makes the link, as before');
select is((select octet_length(link_token_hash) from proposals where id = (select id from prop where kind = 'q')), 32,
  '... with a hash nobody holds');
select lives_ok($$update proposals set link_token_hash = sha256('pmine2'::bytea) where id = (select id from prop where kind = 'q')$$,
  'an owner''s write of a hash ...');
select is((select count(*) from proposals where link_token_hash = sha256('pmine2'::bytea)), 0::bigint, '... stores a hash nobody holds instead');
select throws_ok($$select proposal_issue_token(a, (select id from prop where kind = 'q'), sha256('pmine3'::bytea)) from fx$$,
  '42501', null, 'an owner cannot issue a proposal token');
reset role;

set local role service_role;
select lives_ok($$select proposal_issue_token(a, (select id from prop where kind = 'q'), sha256('psrv'::bytea)) from fx$$, 'the service role issues it');
select is((select link_token_hash = sha256('psrv'::bytea) from proposals where id = (select id from prop where kind = 'q')), true, 'the proposal has the issued hash');
select throws_ok($$select proposal_issue_token(a, (select id from prop where kind = 'q'), substring(sha256('ps'::bytea) from 1 for 31)) from fx$$,
  '22023', null, 'a proposal hash is 32 bytes');
select throws_ok($$select proposal_issue_token(c, (select id from prop where kind = 'q'), sha256('pc'::bytea)) from fx$$,
  '22023', null, 'the proposal must be the client''s');
select throws_ok($$select proposal_issue_token(a, r, sha256('punsent'::bytea)) from fx$$, '22023', null, 'an unsent proposal gets no token');
select throws_ok($$update proposals set link_token_hash = sha256('praw'::bytea) where id = (select id from prop where kind = 'q')$$,
  '42501', null, 'the service role changes a proposal hash only through proposal_issue_token');
update proposals set link_revoked_at = now() where id = (select id from prop where kind = 'q');
select throws_ok($$select proposal_issue_token(a, (select id from prop where kind = 'q'), sha256('poff'::bytea)) from fx$$,
  '22023', null, 'a turned-off proposal link gets no token');
reset role;

-- New link (F28): the owner's write turns the link on with a hash nobody holds (the old token dies); then the server issues
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$update proposals set link_token_hash = null, link_revoked_at = null where id = (select id from prop where kind = 'q')$$,
  'New link: the owner''s step ...');
select is((select (link_token_hash is not null and link_token_hash <> sha256('psrv'::bytea) and link_revoked_at is null)::text
           from proposals where id = (select id from prop where kind = 'q')),
  'true', '... turns the link on with a hash nobody holds: the old token stops working');
reset role;
set local role service_role;
select lives_ok($$select proposal_issue_token(a, (select id from prop where kind = 'q'), sha256('pnew'::bytea)) from fx$$, '... then the server issues the new one');
update proposals set link_expires_at = now() - interval '1 second' where id = (select id from prop where kind = 'q');
select throws_ok($$select proposal_issue_token(a, (select id from prop where kind = 'q'), sha256('pexp'::bytea)) from fx$$,
  '22023', null, 'an expired proposal link gets no token');
reset role;

select * from finish();
rollback;
