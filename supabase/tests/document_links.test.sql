begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(231);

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

-- The document link (Funding Task 11, spec §7): staff make a link with the items it asks for; the /d/ page (Task 12) calls the
-- service-role link functions with the token's hash (fix round 1: every write is bound to the token). Every authorization, hold and upload made
-- here is rolled back with the file (the FR22 cleanup).
-- Fixtures (superuser). Agency 1 has client A on the funding pack: contacts Ana (with an email and a phone) and Ben, a deal of each
-- (Ana's states a revenue of 4,000,000 cents, attested a day ago). Agency 2 has client C. The clients are back-dated a day, as the
-- audit check below reads audit rows.
-- M = owner of agency 1   S = staff (assigned to A)   S0 = staff (no assignment)   M2 = owner of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.n, 'funding', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name, last_name, email, phone)
  select c.id, v.f, v.l, v.e, v.p
  from clients c join (values ('A', 'Ana', 'Lopez', 'ana@example.com', '+15555550100'), ('A', 'Ben', null, null, null), ('C', 'Cid', null, null, null)) v (cn, f, l, e, p)
    on v.cn = c.name;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select p.client_id, p.id, s.id, c.id, 'deal-' || c.first_name, '{"monthly_revenue_stated": 4000000}'
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts c on c.client_id = p.client_id;
-- Task 18: a scope's lender ids are the client's own lenders (FR28). A's are 7, 8 and 100000001 to 100000600 (the scope-size checks
-- below), each named "Lender <id>"; C's is 9.
insert into lenders (id, client_id, name, class) overriding system value
  select v.id, c.id, 'Lender ' || v.id, 'term'
  from clients c
  join (select 'A' as n, g as id from generate_series(7, 8) g
        union all select 'A', g from generate_series(100000001, 100000600) g
        union all select 'C', 9) v on v.n = c.name;
-- Dee (no deal): a name and an email longer than a signer holds (fix round 1, minor 2)
insert into contacts (client_id, first_name, email) select id, repeat('n', 300), repeat('e', 400) || '@example.com' from clients where name = 'A';
-- Eve (no deal): the largest signer, 4-byte characters in a name and an email past their caps (fix round 2, item 4)
insert into contacts (client_id, first_name, email, phone)
  select id, repeat(U&'\+01F600', 300), repeat(U&'\+01F600', 400) || '@example.com', '+15555550199' from clients where name = 'A';
-- other consents a texts revocation must leave alone: Ana's email consent, Ben's sms consent (fix round 2, item 6)
insert into consents (client_id, contact_id, channel, purpose, status, source)
  select c.client_id, c.id, v.ch, 'transactional', 'granted', 'fixture'
  from contacts c join (values ('Ana', 'email'), ('Ben', 'sms')) v (f, ch) on v.f = c.first_name;
-- A's texts, published by M: data sharing (versions 1 and 2), texts, application, credit pull and share summary. No fee-terms text.
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select c.id, v.k, v.t, v.b, sha256(convert_to(v.b, 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients c, (values (1, 'data_sharing', 'Sharing', 'Sharing v1'), (2, 'data_sharing', 'Sharing with lenders', 'Sharing v2'),
                          (3, 'texts', 'Texts', 'Texts v1'), (4, 'application', 'Application', 'Application v1'),
                          (5, 'credit_pull', 'Credit pull', 'Credit pull v1'), (6, 'share_summary', 'Summary', 'Summary v1')) v (n, k, t, b)
  where c.name = 'A'
  order by v.n;
-- the attestation a day ago of Ana's deal revenue, which locks it (Task 10)
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, captured_at)
  select t.client_id, o.contact_id, o.id, 'application', t.id, t.body_sha256, 'granted', '{"attested": {"monthly_revenue_stated": 4000000}}',
         now() - interval '1 day'
  from authorization_texts t join opportunities o on o.client_id = t.client_id and o.name = 'deal-Ana'
  where t.kind = 'application';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'Ana') as ca,
  (select id from contacts where first_name = 'Ben') as cb,
  (select id from contacts where first_name like 'nnn%') as cd,
  (select id from contacts where phone = '+15555550199') as ce,
  (select id from opportunities where name = 'deal-Ana') as deal,
  (select id from opportunities where name = 'deal-Ben') as dealb,
  (select id from authorization_texts where kind = 'data_sharing' and version = 2) as ds2;
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- position:kind:class or authorization kind:title:status of a link's requests
create function pg_temp.requests(p_token text) returns text language sql as $$
  select string_agg(r.position || ':' || r.kind || ':' || coalesce(r.class, r.authorization_kind) || ':' || r.title || ':' || r.status, ',' order by r.position)
  from public.document_requests r join public.document_links l on l.id = r.link_id
  where l.token_hash = sha256(convert_to(p_token, 'UTF8'))
$$;

-- Task 84c (Ruling EN153): the app's two steps for a link. The member makes it (document_link_create, every check; its hash is one nobody
-- holds), then the server issues the token's hash (document_link_issue_token, the service role). The tests name a link by that token.
create function pg_temp.link_create(p_client bigint, p_contact bigint, p_deal bigint, p_hash bytea, p_expires timestamptz, p_items jsonb,
                                    p_due timestamptz) returns bigint language plpgsql as $$
declare
  v_role text := current_setting('role');
  v_link bigint := public.document_link_create(p_client, p_contact, p_deal, p_expires, p_items, p_due);
begin
  perform set_config('role', 'service_role', true);
  perform public.document_link_issue_token(p_client, v_link, p_hash, p_expires);
  perform set_config('role', v_role, true);
  return v_link;
end $$;

-- fix round 2: a document_link_create call whose one authorization item has this kind and scope; a member insert setting one column
create function pg_temp.bad_scope(p_kind text, p_scope jsonb) returns text language sql as $f$
  select format($q$select pg_temp.link_create(a, ca, deal, sha256(%L::bytea), now() + interval '14 days', %L, null) from fx$q$,
                'bad-' || md5(p_kind || p_scope::text), jsonb_build_array(jsonb_build_object('kind', 'authorization', 'authorization_kind', p_kind, 'scope', p_scope)))
$f$;
create function pg_temp.member_insert(p_column text, p_value text) returns text language sql as $f$
  select format($q$insert into document_requests (client_id, link_id, kind, position, title, class, %s)
                   select l.client_id, l.id, 'document', 2, 'Lease', 'business_document', %s
                   from document_links l where l.token_hash = sha256('tok3'::bytea)$q$, p_column, p_value)
$f$;

-- ---------------------------------------------------------------- fix round 3: a cold session (no document_link_create yet)
-- The marker document_link_create sets is undefined here, so current_setting(..., true) is null; the guard must still refuse a member
-- giving a link a reminder (it once let null through). A link and a task made as the superuser, with no reminder.
insert into document_links (client_id, contact_id, token_hash, expires_at) select a, ca, sha256('cold'::bytea), now() + interval '1 day' from fx;
insert into tasks (client_id, contact_id, title) select a, ca, 'Cold task' from fx;
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is(current_setting('trifecta.link_reminder', true), null, 'a cold session has no reminder marker');
select throws_ok($$update document_links set reminder_task_id = (select id from tasks where title = 'Cold task')
                   where token_hash = sha256('cold'::bytea)$$, '42501', null, 'and a member still cannot give a link a reminder');
reset role;

-- ---------------------------------------------------------------- staff S (MFA done) make links
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;

select isnt_empty($$select pg_temp.link_create(a, ca, deal, sha256('tok'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"},{"kind":"authorization","authorization_kind":"data_sharing","scope":{"lender_classes":["Banks"]}}]',
  now() + interval '2 days') from fx$$, 'staff create a link');
select is((select title from tasks order by id desc limit 1), 'Documents still missing: 1 of 1', 'creating a link adds the reminder task');
select is((select row(t.assignee_user_id, t.contact_id = fx.ca, t.opportunity_id = fx.deal, t.due_at = now() + interval '2 days')::text
           from tasks t, fx order by t.id desc limit 1),
  '(44444444-4444-4444-4444-444444444444,t,t,t)', 'the reminder is the caller''s, on the link''s contact and deal, due when asked');
select is(pg_temp.requests('tok'), '1:document:bank_statement:Bank statements:needed,2:authorization:data_sharing:Sharing with lenders:needed',
  'one request per item, each needed; an authorization takes its text''s title');
select is((select r.text_id from document_requests r join document_links l on l.id = r.link_id
           where l.token_hash = sha256('tok'::bytea) and r.kind = 'authorization'), (select ds2 from fx),
  'an authorization is pinned to the newest text version of its kind');
select is((select row(l.client_id = fx.a, l.contact_id = fx.ca, l.opportunity_id = fx.deal, l.uploads, l.revoked_at, l.created_by)::text
           from document_links l, fx where l.token_hash = sha256('tok'::bytea)),
  '(t,t,t,0,,44444444-4444-4444-4444-444444444444)', 'the link is on the client, contact and deal, made by the caller, with no upload yet');
select lives_ok($$select pg_temp.link_create(a, ca, deal, sha256('tok2'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"texts"},{"kind":"document","title":"Photo ID","class":"identity"},
    {"kind":"authorization","authorization_kind":"application","scope":{"issuer":"First Bank","attested":{"monthly_revenue_stated":5000000}}},
    {"kind":"authorization","authorization_kind":"data_sharing","scope":{"lender_classes":["Banks"]}},{"kind":"document","title":" Tax return ","class":"tax_return"}]',
  now() + interval '2 days') from fx$$, 'a link asks for several documents and authorizations');
select is(pg_temp.requests('tok2'),
  '1:document:identity:Photo ID:needed,2:document:tax_return:Tax return:needed,3:authorization:data_sharing:Sharing with lenders:needed,'
  || '4:authorization:application:Application:needed,5:authorization:texts:Texts:needed',
  'documents keep their order, then authorizations follow in the AUTH_KINDS order');
select is((select title from tasks order by id desc limit 1), 'Documents still missing: 2 of 2', 'the reminder counts the documents only');
select lives_ok($$select pg_temp.link_create(a, ca, null, sha256('tok3'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Voided check","class":"business_document"}]', null) from fx$$, 'a link need not be on a deal');
select lives_ok($$select pg_temp.link_create(a, ca, null, sha256('tok50'::bytea), now() + interval '14 days',
  (select jsonb_agg(jsonb_build_object('kind', 'document', 'title', 'Page ' || n, 'class', 'business_document')) from generate_series(1, 50) n), null) from fx$$,
  'a link asks for up to 50 items (LINK_MAX_ITEMS)');

-- refusals
select throws_ok($$select pg_temp.link_create(a, ca, deal, sha256('x1'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"privacy_notice"}]', now()) from fx$$,
  '22023', null, 'an authorization with no published text cannot be requested');
-- F2-B fix round 1 (EN901, M8): a fee box's text is the database's to choose (the fee agreement's own, else another fee's): with no other fee
-- text, its own words
select throws_ok($$select pg_temp.link_create(a, ca, deal, sha256('x1'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"fee_terms"}]', now()) from fx$$,
  'FN011', 'No other fee text is published. Ask an owner to publish one in Settings › Authorizations.', '... a fee box with no other fee text says so');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x2'::bytea), now() + interval '14 days',
  (select jsonb_agg(jsonb_build_object('kind', 'document', 'title', 'Page ' || n, 'class', 'business_document')) from generate_series(1, 51) n), null) from fx$$,
  '22023', null, 'a link asks for at most 50 items');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x3'::bytea), now() + interval '14 days', '[]', null) from fx$$,
  '22023', null, 'a link asks for at least one item');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x4'::bytea), now() + interval '14 days', '[{"kind":"offer"}]', null) from fx$$,
  '22023', null, 'a link asks for documents, stips and authorizations');
select throws_ok($$select pg_temp.link_create(a, ca, deal, sha256('x5'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"attested":{"monthly_revenue_stated":"5000000"}}}]', null) from fx$$,
  '22023', null, 'attested figures are integer cents');
select throws_ok($$select pg_temp.link_create(a, ca, deal, sha256('x6'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"issuer":"First Bank","attested":{"credit_score":700}}}]', null) from fx$$,
  '23514', null, 'only revenue, income and debt are attested');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x7'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"attested":{"monthly_revenue_stated":5000000}}}]', null) from fx$$,
  '22023', null, 'attested figures need the deal they are for');
select throws_ok($$select pg_temp.link_create(a, ca, dealb, sha256('x8'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '22023', null, 'the deal must be the contact''s');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x9'::bytea), now() - interval '1 minute',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '22023', null, 'a link expires in the future');
select throws_ok($$select pg_temp.link_create(a, ca, null, substring(sha256('x10'::bytea) from 1 for 31), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '22023', null, 'the issued hash is 32 bytes');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('tok'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '23505', null, 'two links never share a token');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x11'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements"}]', null) from fx$$,
  '23514', null, 'a requested document names its vault class');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x12'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Statement for SSN 123-45-6789","class":"bank_statement"}]', null) from fx$$,
  'CR020', null, 'a requested title holds no sensitive number');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, class)
  select l.client_id, l.id, 'document', 51, 'One more', 'identity' from document_links l where l.token_hash = sha256('tok50'::bytea)$$,
  '23514', null, 'the database holds a link to 50 requests, also for a direct insert');
-- fix round 1: the scope keys a grant may record (FR27), an empty attestation, the expiry ceiling, MFA
select throws_ok($$select pg_temp.link_create(a, ca, deal, sha256('x15'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"data_sharing","scope":{"recipients":["Lender X"]}}]', null) from fx$$,
  '22023', null, 'a scope key outside its kind''s allow-list is refused');
select throws_ok($$select pg_temp.link_create(a, ca, deal, sha256('x16'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"texts","scope":{"lender_ids":[7]}}]', null) from fx$$,
  '22023', null, 'a key allowed for one kind is refused on another');
select throws_ok($$select pg_temp.link_create(a, ca, deal, sha256('x17'::bytea), now() + interval '14 days',
  format('[{"kind":"authorization","authorization_kind":"application","scope":{"opportunity_id":%s}}]', dealb)::jsonb, null) from fx$$,
  '22023', null, 'the reserved key opportunity_id is refused');
select throws_ok($$select pg_temp.link_create(a, ca, deal, sha256('x18'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"data_sharing","scope":{"signer":{"name":"Someone else"}}}]', null) from fx$$,
  '22023', null, 'the reserved key signer is refused');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, authorization_kind, text_id, scope)
  select l.client_id, l.id, 'authorization', 2, 'data_sharing', fx.ds2, '{"signer": {"name": "Someone else"}}'
  from document_links l, fx where l.token_hash = sha256('tok3'::bytea)$$,
  '23514', null, 'the allow-list also holds for a direct insert');
select throws_ok($$select pg_temp.link_create(a, ca, deal, sha256('x19'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"issuer":"First Bank","attested":{}}}]', null) from fx$$,
  '23514', null, 'an empty attestation is refused');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x20'::bytea), now() + interval '1 year 1 day',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '23514', null, 'a link lives at most a year');
select throws_ok($$update document_links set expires_at = now() + interval '2 years' where token_hash = sha256('tok'::bytea)$$,
  '23514', null, 'nor can its expiry be stretched past a year');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x21'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '42501', null, 'an owner without MFA (aal1) cannot make a link');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
-- fix round 2: the values of the scope keys (22023), a document's scope, the scope cap, the link's creation time
select throws_ok(pg_temp.bad_scope('share_summary', jsonb_build_object('target_client_id', (select c from fx))), '22023', null,
  'target_client_id must be a client the member reaches');
select throws_ok(pg_temp.bad_scope('share_summary', jsonb_build_object('target_client_id', (select a from fx)::text)), '22023', null,
  'target_client_id is a number');
select throws_ok(pg_temp.bad_scope('share_summary', '{"reports": "yes"}'), '22023', null, 'reports is a boolean');
select throws_ok(pg_temp.bad_scope('credit_pull', '{"pull_type": "medium"}'), '22023', null, 'pull_type is soft or hard');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"lender_ids": ["7"]}'), '22023', null, 'lender_ids are numbers');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"lender_ids": [0]}'), '22023', null, 'lender_ids are positive');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"lender_ids": [1.5]}'), '22023', null, 'lender_ids are whole numbers');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"lender_ids": [[7]]}'), '22023', null, 'lender_ids hold no nested array');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"lender_ids": 7}'), '22023', null, 'lender_ids is an array');
select throws_ok(pg_temp.bad_scope('data_sharing', jsonb_build_object('lender_classes', (select jsonb_agg('c' || n) from generate_series(1, 21) n))),
  '22023', null, 'at most 20 lender classes');
select throws_ok(pg_temp.bad_scope('data_sharing', jsonb_build_object('lender_classes', jsonb_build_array(repeat('c', 61)))), '22023', null,
  'a lender class is at most 60 characters');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"data_classes": [7]}'), '22023', null, 'data classes are strings');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"data_classes": "bank_statement"}'), '22023', null, 'data_classes is an array');
select throws_ok(pg_temp.bad_scope('application', jsonb_build_object('product', repeat('p', 121))), '22023', null, 'a product is at most 120 characters');
select throws_ok(pg_temp.bad_scope('application', '{"issuer": 7}'), '22023', null, 'an issuer is a string');
select throws_ok(pg_temp.bad_scope('application', '{"attested": {"monthly_revenue_stated": -1}}'), '22023', null, 'attested cents are not negative');
select throws_ok(pg_temp.bad_scope('application', '{"attested": {"monthly_revenue_stated": [5000000]}}'), '22023', null,
  'an attested figure is a number, not a list');
select lives_ok($$select pg_temp.link_create(a, ca, deal, sha256('good-scopes'::bytea), now() + interval '14 days',
  jsonb_build_array(
    jsonb_build_object('kind', 'authorization', 'authorization_kind', 'share_summary', 'scope', jsonb_build_object('target_client_id', a, 'target_name', 'A', 'reports', true)),
    '{"kind": "authorization", "authorization_kind": "credit_pull", "scope": {"pull_type": "soft"}}'::jsonb,
    '{"kind": "authorization", "authorization_kind": "data_sharing", "scope": {"lender_ids": [7, 8], "lender_classes": ["Banks"], "data_classes": ["Bank statements"]}}'::jsonb,
    '{"kind": "authorization", "authorization_kind": "application", "scope": {"lender_ids": [7], "product": "Term loan", "issuer": "First Bank", "attested": {"monthly_revenue_stated": 4000000}}}'::jsonb),
  null) from fx$$, 'well-formed values of every key pass');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x22'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement","scope":{"lender_ids":[7]}}]', null) from fx$$,
  '22023', null, 'a document item takes no scope');
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x23'::bytea), now() + interval '14 days',
  (select jsonb_build_array(jsonb_build_object('kind', 'authorization', 'authorization_kind', 'data_sharing',
                                               'scope', jsonb_build_object('lender_classes', '["Banks"]'::jsonb, 'lender_ids', jsonb_agg(100000000 + n))))
   from generate_series(1, 600) n), null) from fx$$,
  '23514', null, 'a request scope is at most 6000 bytes');
select throws_ok($$insert into document_links (client_id, contact_id, token_hash, expires_at, created_by, created_at)
  select a, ca, sha256('x24'::bytea), now() + interval '5 years', '44444444-4444-4444-4444-444444444444', now() + interval '5 years' from fx$$,
  '23514', null, 'a member cannot move a link''s creation time to stretch its expiry past a year');
select lives_ok($$insert into document_links (client_id, contact_id, token_hash, expires_at, created_by, created_at)
  select a, ca, sha256('x25'::bytea), now() + interval '1 day', '44444444-4444-4444-4444-444444444444', '2000-01-01' from fx$$,
  'a member''s link insert');
select is((select created_at from document_links where (created_by, expires_at) = ('44444444-4444-4444-4444-444444444444', now() + interval '1 day')), now(),
  'its creation time is now, whatever was sent (the link is found by its author and expiry: its hash is not x25''s, EN153)');
-- Task 13: every box names its recipient (authorization_scope_required, 23514 for every writer), and the receiving business is shown
-- by its own name (FR28, 22023); a list of names is never empty and a name never blank (22023)
select throws_ok(pg_temp.bad_scope('share_summary', jsonb_build_object('target_client_id', (select a from fx), 'target_name', 'Another business', 'reports', true)),
  '22023', null, 'the receiving business is named by its own name (FR28)');
select throws_ok(pg_temp.bad_scope('share_summary', jsonb_build_object('target_client_id', (select a from fx), 'reports', true)), '23514', null,
  'a summary names the business that receives it');
select throws_ok(pg_temp.bad_scope('share_summary', jsonb_build_object('target_client_id', (select a from fx), 'target_name', '  ')), '22023', null,
  'the receiving business''s name is not blank');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"data_classes": ["Bank statements"]}'), '23514', null, 'data sharing names the kinds of lender');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"lender_classes": []}'), '22023', null, 'an empty list of lenders names no one');
select throws_ok(pg_temp.bad_scope('application', '{"product": "Term loan"}'), '23514', null, 'an application names who receives it');
select throws_ok(pg_temp.bad_scope('application', '{"issuer": " ", "product": "Term loan"}'), '22023', null, 'an issuer is not blank');
-- Task 18, FR28: lender ids are this client's lenders, and lender names are theirs as the client is shown them (22023)
select throws_ok(pg_temp.bad_scope('data_sharing', '{"lender_classes": ["Banks and SBA lenders"], "lender_ids": [7, 9]}'), '22023', null,
  'a lender id of another client is refused');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"lender_classes": ["Banks and SBA lenders"], "lender_ids": [7, 8], "lender_names": ["Lender 8", "Lender 7"]}'),
  '22023', null, 'each lender name is its lender id''s, position by position');
select throws_ok(pg_temp.bad_scope('data_sharing', '{"lender_classes": ["Banks and SBA lenders"], "lender_ids": [7, 8], "lender_names": ["Lender 7"]}'),
  '22023', null, 'every lender id has its name');
select throws_ok(pg_temp.bad_scope('application', '{"issuer": "First Bank", "lender_names": ["Lender 9"]}'), '22023', null,
  'without ids, each name is one of this client''s lenders');
select throws_ok(pg_temp.bad_scope('application', '{"issuer": "First Bank", "lender_names": []}'), '22023', null, 'a list of lender names is never empty');
select throws_ok(pg_temp.bad_scope('application', '{"issuer": "First Bank", "lender_names": "Lender 7"}'), '22023', null, 'lender_names is a list');
select lives_ok(pg_temp.bad_scope('data_sharing', '{"lender_classes": ["Banks and SBA lenders"], "lender_ids": [7, 8], "lender_names": ["Lender 7", "Lender 8"]}'),
  'lender ids with their own names pass');
select lives_ok(pg_temp.bad_scope('application', '{"issuer": "First Bank", "product": "Term loan", "lender_names": ["Lender 8"]}'),
  'the name of one of this client''s lenders passes without ids');
-- Task 18 fix round 1, C1: no lender oracle across agencies. A request for a client the member cannot reach gets RLS's answer (42501)
-- before any scope check reads that client's lenders, whether the scope names C's real lender or a guess. C gets a text and a link
-- (superuser); O is a user in no agency.
reset role;
insert into auth.users (id) values ('33333333-3333-3333-3333-333333333333');
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select c, 'data_sharing', 'Sharing', 'Sharing C', sha256('Sharing C'::bytea), '22222222-2222-2222-2222-222222222222' from fx;
insert into document_links (client_id, contact_id, token_hash, expires_at)
  select c, (select id from contacts where first_name = 'Cid'), sha256('c-link'::bytea), now() + interval '1 day' from fx;
create temp table cx as
select l.client_id as c, l.id as link, t.id as text
from document_links l join authorization_texts t on t.client_id = l.client_id
where l.token_hash = sha256('c-link'::bytea);
grant select on cx to authenticated;
create function pg_temp.c_request(p_scope text) returns text language sql as $f$
  select format($q$insert into document_requests (client_id, link_id, kind, position, authorization_kind, text_id, scope)
                   select c, link, 'authorization', 1, 'data_sharing', text, %L from cx$q$, p_scope)
$f$;
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok(pg_temp.c_request('{"lender_classes": ["Banks"], "lender_names": ["Lender 9"]}'), '42501', null,
  'C''s real lender name gets the RLS answer');
select throws_ok(pg_temp.c_request('{"lender_classes": ["Banks"], "lender_names": ["Nope"]}'), '42501', null, 'and so does a guessed name');
select throws_ok(pg_temp.c_request('{"lender_classes": ["Banks"], "lender_ids": [9]}'), '42501', null, 'C''s real lender id gets the RLS answer');
select throws_ok(pg_temp.c_request('{"lender_classes": ["Banks"], "lender_ids": [99999]}'), '42501', null, 'and so does a guessed id');
do $$ begin perform pg_temp.as('33333333-3333-3333-3333-333333333333', 'aal1'); end $$;
select throws_ok(pg_temp.c_request('{"lender_classes": ["Banks"], "lender_names": ["Nope"]}'), '42501', null,
  'a user in no agency, at aal1, gets the same answer');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
-- fix round 1, FR29: the product is one of the funding pack's. Task 14b, FR36 and FR37: merchant cash advances and revenue-based
-- financing are on, as products and in an issuer's name (rule 8 is gone)
select throws_ok(pg_temp.bad_scope('application', '{"issuer": "First Bank", "product": "Factoring"}'), '22023', null,
  'a product off the funding pack''s list is refused (FR29)');
select lives_ok(pg_temp.bad_scope('application', '{"issuer": "Fast MCA Funding", "product": "Merchant cash advance"}'),
  'a merchant cash advance from an issuer that names it passes (FR36)');
select lives_ok(pg_temp.bad_scope('application', '{"issuer": "Revenue-based Capital", "product": "Revenue-based financing"}'),
  'revenue-based financing from an issuer that names it passes (FR37)');
select lives_ok(pg_temp.bad_scope('application', '{"issuer": "First Bank", "product": "Term loan"}'), 'a listed product with a plain issuer passes');

-- the link's columns: only its expiry changes, and it is turned off once
select lives_ok($$update document_links set expires_at = now() + interval '7 days' where token_hash = sha256('tok'::bytea)$$,
  'staff change a link''s expiry');
select throws_ok($$update document_links set token_hash = sha256('other'::bytea) where token_hash = sha256('tok'::bytea)$$,
  '42501', null, 'a link''s token cannot change');
select throws_ok($$update document_links set uploads = 5 where token_hash = sha256('tok'::bytea)$$,
  '42501', null, 'members cannot change the upload count');
select throws_ok($$delete from document_links$$, '42501', null, 'links are turned off, not deleted');

do $$ begin perform pg_temp.as('77777777-7777-7777-7777-777777777777', 'aal2'); end $$;
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x13'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '42501', null, 'staff not assigned to the client cannot make a link');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select pg_temp.link_create(a, ca, null, sha256('x14'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '42501', null, 'another agency''s owner cannot make a link');

-- ---------------------------------------------------------------- the link's ids (superuser), then the service role
reset role;
create temp table lx as
select
  (select id from document_links where token_hash = sha256('tok'::bytea)) as link1,
  (select id from document_links where token_hash = sha256('tok2'::bytea)) as link2,
  (select id from document_links where token_hash = sha256('tok3'::bytea)) as link3,
  sha256('tok'::bytea) as h1, sha256('tok2'::bytea) as h2, sha256('tok3'::bytea) as h3,
  (select r.id from document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok'::bytea) and r.kind = 'document') as bank,
  (select r.id from document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok'::bytea) and r.kind = 'authorization') as ds,
  (select r.id from document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok2'::bytea) and r.class = 'identity') as photo,
  (select r.id from document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok2'::bytea) and r.authorization_kind = 'texts') as texts,
  (select r.id from document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok2'::bytea) and r.authorization_kind = 'application') as app,
  (select r.id from document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok3'::bytea)) as check3;
grant select on lx to authenticated, service_role;

-- the service role has no usage on private and no grant on vault_secrets, so these calls pass only as security definers (FC1)
set local request.jwt.claims = '';
set local role service_role;

select isnt_empty($$select b.* from fx, lx, link_document_begin(a, h1, bank, 'application/pdf', 1000, '\x00'::bytea, 'v1') b$$,
  'the link starts an upload for its own request');
select throws_ok($$select b.* from fx, lx, link_document_begin(c, h1, bank, 'application/pdf', 1000, '\x00'::bytea, 'v1') b$$,
  '22023', 'link not found', 'the link refuses another client');
select throws_ok($$select b.* from fx, lx, link_document_begin(a, sha256('nope'::bytea), bank, 'application/pdf', 1000, '\x00'::bytea, 'v1') b$$,
  '22023', 'link not found', 'an unknown link gets the same answer');
select throws_ok($$select b.* from fx, lx, link_document_begin(a, h1, check3, 'application/pdf', 1000, '\x00'::bytea, 'v1') b$$,
  '22023', 'request not found', 'the link takes uploads for its own requests only');
select throws_ok($$select b.* from fx, lx, link_document_begin(a, h1, ds, 'application/pdf', 1000, '\x00'::bytea, 'v1') b$$,
  '22023', 'request not found', 'an authorization takes no upload');
select throws_ok($$select b.* from fx, lx, link_document_begin(a, h1, bank, 'image/gif', 1000, '\x00'::bytea, 'v1') b$$,
  '22023', 'unknown file type', 'the type comes from the list (PDF, JPEG, PNG, HEIC, and text for dispute letters)');
select throws_ok($$select b.* from fx, lx, link_document_begin(a, h1, bank, 'text/plain', 1000, '\x00'::bytea, 'v1') b$$,
  '23514', null, 'plain text is only for dispute letters');
select throws_ok($$select b.* from fx, lx, link_document_begin(a, h1, bank, 'application/pdf', 26214401, '\x00'::bytea, 'v1') b$$,
  '23514', null, 'a file is at most 25 MB');

reset role;
select is((select row(d.status, d.source, d.uploaded_by, d.class, d.contact_id = fx.ca, d.opportunity_id = fx.deal, d.file_name, d.mime, d.size_bytes)::text
           from vault_documents d, fx where d.id = (select vault_document_id from document_requests where id = (select bank from lx))),
  '(pending,link,,bank_statement,t,t,bank-statement-1.pdf,application/pdf,1000)',
  'the upload is a pending vault document from the link: the request''s class, the link''s contact and deal, no user');
select ok((select l.uploads = 1 and s.kek_version = 'v1' and s.wrapped_key = '\x00'::bytea
           from document_links l, document_requests r, private.vault_secrets s
           where l.id = (select link1 from lx) and r.id = (select bank from lx) and s.document_id = r.vault_document_id),
  'its wrapped key is kept and the link counts the upload; refused calls count nothing');

set local role service_role;
select lives_ok($$select link_document_complete(a, h1, (select vault_document_id from document_requests where id = bank)) from fx, lx$$,
  'the link completes its upload');
select is((select status from document_requests where id = (select bank from lx)), 'received', 'completing marks the request received');
select throws_ok($$select link_document_complete(a, h1, (select vault_document_id from document_requests where id = bank)) from fx, lx$$,
  '22023', 'request not found', 'an upload completes once');
select throws_ok($$select b.* from fx, lx, link_document_begin(a, h1, bank, 'application/pdf', 1000, '\x00'::bytea, 'v1') b$$,
  '22023', 'request not found', 'a received document takes no more uploads');

reset role;
select is((select row(d.status, d.received_on = current_date, r.received_at is not null)::text
           from document_requests r join vault_documents d on d.id = r.vault_document_id where r.id = (select bank from lx)),
  '(stored,t,t)', 'the document is stored, received today');
select is((select string_agg(l.action || ':' || coalesce(l.user_id::text, 'link'), ',' order by l.id) from vault_access_log l
           where l.item_kind = 'document' and l.item_id = (select vault_document_id from document_requests where id = (select bank from lx))),
  'upload:link', 'the upload is logged once, with no user');

-- ---------------------------------------------------------------- owner M reviews the upload (FR32: only those who can open the file)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select document_request_review(bank, 'replace', '  ') from lx$$, '22023', null, 'asking for a replacement needs a reason');
select throws_ok($$select document_request_review(bank, 'replace', 'SSN 123-45-6789 is unreadable') from lx$$, 'CR020', null,
  'a reason holds no sensitive number');
select throws_ok($$select document_request_review(bank, 'received', null) from lx$$, '22023', null, 'staff accept or ask to replace');
select throws_ok($$select document_request_review(photo, 'accepted', null) from lx$$, '22023', null, 'a document not received yet is not reviewed');
select throws_ok($$select document_request_review(ds, 'accepted', null) from lx$$, '22023', null, 'an authorization is not reviewed');
select lives_ok($$select document_request_review(bank, 'replace', ' Page 2 is missing ') from lx$$, 'staff ask the client to replace a file');
select is((select row(status, reason)::text from document_requests where id = (select bank from lx)), '(replace,"Page 2 is missing")',
  'the request asks for a replacement, with the reason');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select document_request_review(bank, 'accepted', null) from lx$$, 'CR007', null,
  'staff without the vault grant do not review a file they cannot open (FR32)');
select throws_ok($$update document_requests set status = 'accepted', reason = null where id = (select bank from lx)$$, 'CR007', null,
  'nor change its review directly');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select document_request_review(bank, 'accepted', null) from lx$$, '42501', null, 'another agency cannot review the request');

-- ruling FR27: what the client is asked is frozen; members change only a received file's review
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$update document_requests set scope = '{"lender_classes": ["Banks", "Card issuers"]}' where id = (select ds from lx)$$, '42501', null,
  'members cannot change a request''s scope');
select throws_ok($$update document_requests set text_id = (select id from authorization_texts where kind = 'data_sharing' and version = 1)
  where id = (select ds from lx)$$, '42501', null, 'members cannot change the text version shown');
select throws_ok($$update document_requests set authorization_kind = 'texts' where id = (select ds from lx)$$, '42501', null,
  'members cannot change an authorization''s kind');
select throws_ok($$update document_requests set status = 'done' where id = (select ds from lx)$$, '42501', null,
  'members cannot mark an authorization given');
select throws_ok($$update document_requests set status = 'received' where id = (select photo from lx)$$, '42501', null,
  'members cannot mark a document received');
select throws_ok($$update document_requests set vault_document_id = null where id = (select bank from lx)$$, '42501', null,
  'members cannot move a request off its upload');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, class, status)
  select l.client_id, l.id, 'document', 2, 'Lease', 'business_document', 'received' from document_links l where l.token_hash = sha256('tok3'::bytea)$$,
  '42501', null, 'members insert requests only as needed');
select throws_ok(pg_temp.member_insert('vault_document_id', '(select vault_document_id from document_requests where id = (select bank from lx))'),
  '42501', null, 'members insert no upload');
select throws_ok(pg_temp.member_insert('authorization_id', '(select min(id) from authorizations)'), '42501', null, 'members insert no grant');
select throws_ok(pg_temp.member_insert('reason', quote_literal('Blurry')), '42501', null, 'members insert no reason');
-- Task 23: a member may name a stip of a submission on the link's own deal (submissions.test.sql); any other stip id is refused
select throws_ok(pg_temp.member_insert('stip_id', '1'), '22023', null, 'members insert no stip id that is not a stip of the link''s deal');
select throws_ok(pg_temp.member_insert('offer_id', '1'), '42501', null, 'members insert no offer id');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, authorization_kind, text_id, scope)
  select l.client_id, l.id, 'authorization', 2, 'share_summary', t.id, jsonb_build_object('target_client_id', fx.c)
  from document_links l, fx, authorization_texts t where l.token_hash = sha256('tok3'::bytea) and t.kind = 'share_summary'$$,
  '22023', null, 'a member''s direct insert cannot point target_client_id at a client they do not reach');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, authorization_kind, text_id, scope)
  select l.client_id, l.id, 'authorization', 2, 'share_summary', t.id, jsonb_build_object('target_client_id', fx.a, 'target_name', 'Not A')
  from document_links l, fx, authorization_texts t where l.token_hash = sha256('tok3'::bytea) and t.kind = 'share_summary'$$,
  '22023', null, 'nor show the receiving business under another name (FR28)');
reset role;
set local request.jwt.claims = '';
set local role service_role;
select throws_ok($$update document_requests set scope = '{}' where id = (select ds from lx)$$, '42501', null,
  'no role, the service role included, changes what the client is asked');
select throws_ok($$update document_requests set title = 'Other words' where id = (select ds from lx)$$, '42501', null,
  'an authorization''s title is frozen');
select throws_ok($$update document_requests set class = 'identity' where id = (select ds from lx)$$, '42501', null,
  'an authorization''s class is frozen');
select throws_ok($$update document_requests set position = 9 where id = (select bank from lx)$$, '42501', null, 'a request''s position is frozen');
select throws_ok($$update document_requests set kind = 'stip' where id = (select bank from lx)$$, '42501', null, 'a request''s kind is frozen');
select throws_ok($$update document_requests set link_id = (select link3 from lx) where id = (select bank from lx)$$, '42501', null,
  'a request stays on its link');
select throws_ok($$update document_requests set client_id = (select c from fx) where id = (select bank from lx)$$, '42501', null,
  'a request stays on its client');
select throws_ok($$delete from document_requests where id = (select bank from lx)$$, '42501', null, 'the service role deletes no request');
select throws_ok($$delete from document_links where id = (select link3 from lx)$$, '42501', null, 'the service role deletes no link');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, authorization_kind, text_id, scope)
  select l.client_id, l.id, 'authorization', 2, 'data_sharing', fx.ds2, '{"data_classes": ["Bank statements"]}'
  from document_links l, fx where l.token_hash = sha256('tok3'::bytea)$$,
  '23514', null, 'the recipient check holds for the service role too');
reset role;

-- the client uploads the replacement
reset role;
set local request.jwt.claims = '';
set local role service_role;
select isnt_empty($$select b.* from fx, lx, link_document_begin(a, h1, bank, 'image/png', 2000, '\x01'::bytea, 'v1') b$$,
  'a file asked to be replaced takes a new upload');
select is((select d.file_name from vault_documents d where d.id = (select vault_document_id from document_requests where id = (select bank from lx))),
  'bank-statement-2.png', 'the request now points at the new upload, named as the next file of its class');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select document_request_review(bank, 'accepted', null) from lx$$, '22023', null,
  'a file still uploading is not accepted (fix round 1, M2)');
select throws_ok($$update document_requests set status = 'accepted', reason = null where id = (select bank from lx)$$, '22023', null,
  'nor accepted by a direct update (fix round 3)');
reset role;
set local request.jwt.claims = '';
set local role service_role;
select lives_ok($$select link_document_complete(a, h1, (select vault_document_id from document_requests where id = bank)) from fx, lx$$,
  'the replacement completes');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select document_request_review(bank, 'accepted', null) from lx$$, 'the owner accepts the replacement');
select is((select row(status, reason)::text from document_requests where id = (select bank from lx)), '(accepted,)', 'accepted, and the reason is cleared');

-- ---------------------------------------------------------------- authorizations through the link (service role)
reset role;
set local request.jwt.claims = '';
set local role service_role;
select isnt((select link_authorize(a, h1, ds, '203.0.113.7', 'Mozilla/5.0') from fx, lx), null, 'the client agrees to data sharing through the link');
select throws_ok($$select link_authorize(a, h1, ds, '203.0.113.7', 'Mozilla/5.0') from fx, lx$$, '22023', 'request not found',
  'an authorization is given once per request');
select throws_ok($$select link_authorize(a, h1, bank, null, null) from fx, lx$$, '22023', 'request not found', 'a document is not an authorization');
select throws_ok($$select link_authorize(c, h1, ds, null, null) from fx, lx$$, '22023', 'link not found', 'the link refuses another client here too');

reset role;
select is((select row(a.status, a.kind, a.text_id = fx.ds2, a.text_sha256 = t.body_sha256, a.contact_id = fx.ca, a.opportunity_id = fx.deal, a.ip,
                      a.user_agent, a.recorded_by, a.captured_at = now())::text
           from authorizations a join authorization_texts t on t.id = a.text_id, fx where a.kind = 'data_sharing'),
  '(granted,data_sharing,t,t,t,t,203.0.113.7,Mozilla/5.0,,t)',
  'the grant records the text version shown and its hash, the contact and deal, the IP, the user agent and the time');
select is((select scope from authorizations where kind = 'data_sharing'),
  '{"lender_classes": ["Banks"], "signer": {"name": "Ana Lopez", "email": "ana@example.com", "phone": "+15555550100"}}'::jsonb,
  'its scope is the request''s, plus the signer''s name, email and phone');
select is((select row(r.status, r.authorization_id = a.id)::text from document_requests r, authorizations a
           where r.id = (select ds from lx) and a.kind = 'data_sharing'),
  '(done,t)', 'the request is done and points at the grant');
select is((select action || ':' || coalesce(actor_user_id::text, 'link') from audit_log where object_type = 'authorization' order by id desc limit 1),
  'authorization.granted:link', 'the grant is audited, with no actor');

set local role service_role;
select isnt((select link_authorize(a, h2, texts, '203.0.113.7', repeat('x', 500)) from fx, lx), null, 'the client agrees to texts');
select isnt((select link_authorize(a, h2, app, null, null) from fx, lx), null, 'the client attests the figures');
reset role;
select is((select count(*) from consents where evidence like 'authorization #%'), 1::bigint, 'the texts box also writes the consent row');
select is((select row(c.channel, c.purpose, c.status, c.source, c.evidence = 'authorization #' || a.id, c.contact_id = fx.ca)::text
           from consents c, authorizations a, fx where a.kind = 'texts' and c.evidence like 'authorization #%'),
  '(sms,transactional,granted,"document link",t,t)', 'an sms, transactional, granted consent from the document link, with the grant as evidence');
select is((select char_length(user_agent) from authorizations where kind = 'texts'), 400, 'a long user agent is cut to 400 characters, not refused');
select is((select custom ->> 'monthly_revenue_stated' from opportunities where id = (select deal from fx)), '5000000',
  'a new attestation updates the attested figures');
select is((select scope - 'signer' from authorizations where kind = 'application' order by id desc limit 1),
  jsonb_build_object('issuer', 'First Bank', 'attested', jsonb_build_object('monthly_revenue_stated', 5000000), 'opportunity_id', (select deal from fx)),
  'an application grant names its deal and the attested figures');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 6000000}' where id = (select deal from fx)$$, 'CR021', null,
  'the new attestation locks the figures');

-- ---------------------------------------------------------------- fix round 1: the lock per figure, the deal at tick time, the signer
-- link 4 attests the debt only; links 5 and 6 test the deal when the client ticks; link 7 is Dee's (no deal)
select lives_ok($$select pg_temp.link_create(a, ca, deal, sha256('tok4'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"issuer":"First Bank","attested":{"monthly_debt_stated":100000}}}]', null) from fx$$,
  'a link asks to attest the debt only');
select lives_ok($$select pg_temp.link_create(a, ca, deal, sha256('tok5'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"lender_ids":[7],"product":"Term loan","issuer":"First Bank"}}]', null) from fx$$,
  'a link asks for an application authorization');
select lives_ok($$select pg_temp.link_create(a, cb, dealb, sha256('tok6'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"issuer":"First Bank","attested":{"monthly_revenue_stated":4000000}}}]', null) from fx$$,
  'a link on Ben''s deal asks to attest a figure');
select lives_ok($$select pg_temp.link_create(a, cd, null, sha256('tok7'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"data_sharing","scope":{"lender_classes":["Banks"]}}]', null) from fx$$, 'a link for Dee');
reset role;
set local request.jwt.claims = '';
set local role service_role;
select isnt((select link_authorize(fx.a, sha256('tok4'::bytea), r.id, null, null)
             from fx, document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok4'::bytea)), null,
  'the client attests the debt');
reset role;
select is((select custom -> 'monthly_debt_stated' from opportunities where id = (select deal from fx)), '100000'::jsonb, 'the debt is written to the deal');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 6000000}' where id = (select deal from fx)$$, 'CR021', null,
  'after a debt-only attestation, revenue stays locked to the earlier attested value');
select throws_ok($$update opportunities set custom = custom || '{"monthly_debt_stated": 200000}' where id = (select deal from fx)$$, 'CR021', null,
  'and the debt is locked to its own attestation');
-- FR25 per figure: the revocation of the newest grant withdraws the earlier ones of the deal (dated apart here, as they would be)
reset role;
update authorizations set captured_at = now() - interval '2 hours' where kind = 'application' and scope -> 'attested' ? 'monthly_revenue_stated'
  and captured_at = now();
update authorizations set captured_at = now() - interval '1 hour' where kind = 'application' and scope -> 'attested' ? 'monthly_debt_stated';
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
do $$ begin perform authorization_revoke((select id from authorizations where kind = 'application' and scope -> 'attested' ? 'monthly_debt_stated'), null); end $$;
select lives_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 6000000, "monthly_debt_stated": 200000}'
  where id = (select deal from fx)$$, 'revoking the newest attestation falls back to nothing older for that deal (FR25)');

-- the deal is checked when the client ticks
reset role;
update opportunities set contact_id = (select cb from fx) where id = (select deal from fx);
set local request.jwt.claims = '';
set local role service_role;
select throws_ok($$select link_authorize(fx.a, sha256('tok5'::bytea), r.id, null, null)
  from fx, document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok5'::bytea)$$, '22023', 'request not found',
  'an application whose deal moved to another contact is refused at the tick');
reset role;
update opportunities set contact_id = (select ca from fx) where id = (select deal from fx);
delete from opportunities where id = (select dealb from fx);
set local role service_role;
select throws_ok($$select link_authorize(fx.a, sha256('tok6'::bytea), r.id, null, null)
  from fx, document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok6'::bytea)$$, '22023', 'request not found',
  'attested figures are refused once the link has no deal');
select isnt((select link_authorize(fx.a, sha256('tok5'::bytea), r.id, null, null)
             from fx, document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok5'::bytea)), null,
  'back on the contact, the application is given');
select isnt((select link_authorize(fx.a, sha256('tok7'::bytea), r.id, null, null)
             from fx, document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok7'::bytea)), null,
  'Dee agrees to data sharing');
reset role;
select is((select array[char_length(scope -> 'signer' ->> 'name'), char_length(scope -> 'signer' ->> 'email')] from authorizations
           where contact_id = (select cd from fx)), array[200, 320],
  'an oversized name and email are cut to 200 and 320 characters, so they never block the tick');

-- revoking the texts authorization withdraws the sms consent (minor 1)
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
do $$ begin perform authorization_revoke((select id from authorizations where kind = 'texts' and status = 'granted'), 'Client asked by phone'); end $$;
reset role;
select is((select c.status || ':' || c.evidence from consents c, fx
           where c.contact_id = fx.ca and c.channel = 'sms' and c.purpose = 'transactional' order by c.captured_at desc, c.id desc limit 1),
  'revoked:authorization #' || (select id from authorizations where kind = 'texts' and status = 'revoked'),
  'revoking the texts authorization writes a revoked sms consent, so the send gate stops');
select is((select string_agg(c.channel || ':' || c.status, ',' order by c.channel)
           from consents c join contacts k on k.id = c.contact_id
           where (k.first_name = 'Ana' and c.channel = 'email') or (k.first_name = 'Ben' and c.channel = 'sms')),
  'email:granted,sms:granted', 'and leaves Ana''s email consent and Ben''s sms consent as they were');

-- the lock per figure (fix round 2): income attested once and revoked, then a later debt attestation. Dated after everything above.
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, captured_at)
  select t.client_id, fx.ca, fx.deal, 'application', t.id, t.body_sha256, 'granted', '{"attested": {"annual_income_stated": 9000000}}',
         now() + interval '1 minute'
  from authorization_texts t, fx where t.kind = 'application';
insert into authorizations (client_id, contact_id, opportunity_id, kind, status, revokes_id, scope, captured_at)
  select a.client_id, a.contact_id, a.opportunity_id, 'application', 'revoked', a.id, a.scope, now() + interval '2 minutes'
  from authorizations a where a.status = 'granted' and a.scope -> 'attested' ? 'annual_income_stated';
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, captured_at)
  select t.client_id, fx.ca, fx.deal, 'application', t.id, t.body_sha256, 'granted', '{"attested": {"monthly_debt_stated": 300000}}',
         now() + interval '3 minutes'
  from authorization_texts t, fx where t.kind = 'application';
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select lives_ok($$update opportunities set custom = custom || '{"annual_income_stated": 9500000}' where id = (select deal from fx)$$,
  'a figure only an old, revoked grant attested is free');
select throws_ok($$update opportunities set custom = custom || '{"monthly_debt_stated": 400000}' where id = (select deal from fx)$$, 'CR021', null,
  'while a later grant''s figure is locked');

-- the largest signer on a scope near its cap still fits an authorization (fix round 2, item 4)
select lives_ok($$select pg_temp.link_create(a, ce, null, sha256('tok8'::bytea), now() + interval '14 days',
  (select jsonb_build_array(jsonb_build_object('kind', 'authorization', 'authorization_kind', 'data_sharing',
                                               'scope', jsonb_build_object('lender_classes', '["Banks"]'::jsonb, 'lender_ids', jsonb_agg(100000000 + n))))
   from generate_series(1, 541) n), null) from fx$$, 'a link for Eve with a scope near the cap');
reset role;
select ok((select octet_length(r.scope::text) between 5900 and 6000 from document_requests r join document_links l on l.id = r.link_id
           where l.token_hash = sha256('tok8'::bytea)), 'the request scope is just under 6000 bytes');
set local request.jwt.claims = '';
set local role service_role;
select isnt((select link_authorize(fx.a, sha256('tok8'::bytea), r.id, null, null)
             from fx, document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok8'::bytea)), null,
  'Eve agrees: the scope and the largest signer fit');
reset role;
select ok((select octet_length(scope::text) <= 10000 and char_length(scope -> 'signer' ->> 'name') = 200
                  and octet_length(scope -> 'signer' ->> 'email') = 1280
           from authorizations where contact_id = (select ce from fx)),
  'the grant holds 200 four-byte characters of name and 320 of email, under 10000 bytes');

-- a contact delete still takes its links and their requests: cascades need no delete grant
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
delete from contacts where id = (select cd from fx);
reset role;
select is((select count(*) from document_links where token_hash = sha256('tok7'::bytea)), 0::bigint, 'a deleted contact''s links go with it');

-- ---------------------------------------------------------------- fix round 1, FR30: the reminder's title stays true
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select lives_ok($$select pg_temp.link_create(a, ca, deal, sha256('tok9'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Lease","class":"business_document"},{"kind":"document","title":"Voided check","class":"business_document"}]',
  now() + interval '2 days') from fx$$, 'a link asks for two documents');
reset role;
create temp table rx as
select (select id from document_links where token_hash = sha256('tok9'::bytea)) as link9,
       (select r.id from document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok9'::bytea) and r.position = 1) as lease,
       (select r.id from document_requests r join document_links l on l.id = r.link_id where l.token_hash = sha256('tok9'::bytea) and r.position = 2) as check9;
grant select on rx to authenticated, service_role;
-- the link's reminder: title, then whether it is done
create function pg_temp.reminder9() returns text language sql as $f$
  select t.title || ':' || (t.done_at is not null) from public.tasks t join public.document_links l on l.reminder_task_id = t.id
  where l.token_hash = sha256('tok9'::bytea)
$f$;
-- the client uploads one file of the link (service role, as the /d/ page does)
create function pg_temp.upload9(p_request bigint) returns void language plpgsql as $f$
begin
  perform b.* from public.link_document_begin((select a from fx), sha256('tok9'::bytea), p_request, 'application/pdf', 1000, '\x00'::bytea, 'v1') b;
  perform public.link_document_complete((select a from fx), sha256('tok9'::bytea),
                                        (select vault_document_id from public.document_requests where id = p_request));
end $f$;
grant execute on function pg_temp.upload9(bigint) to service_role;
select is(pg_temp.reminder9(), 'Documents still missing: 2 of 2:false', 'the link points at its reminder, open');
set local request.jwt.claims = '';
set local role service_role;
do $$ begin perform pg_temp.upload9((select lease from rx)); end $$;
reset role;
select is(pg_temp.reminder9(), 'Documents still missing: 1 of 2:false', 'one file in: 1 of 2, still open');
set local role service_role;
do $$ begin perform pg_temp.upload9((select check9 from rx)); end $$;
reset role;
select is(pg_temp.reminder9(), 'Documents still missing: 0 of 2:true', 'both files in: 0 of 2, done');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select document_request_review(lease, 'replace', 'Page 3 is cut off') from rx$$, 'the owner sends the lease back');
reset role;
select is(pg_temp.reminder9(), 'Documents still missing: 1 of 2:false', 'one sent back: 1 of 2, reopened');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select document_request_review(lease, 'accepted', null) from rx$$, 'the owner accepts the lease after all');
reset role;
select is(pg_temp.reminder9(), 'Documents still missing: 0 of 2:true', 'accepted: done again');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$update document_requests set status = 'replace', reason = 'Blurry' where id = (select check9 from rx)$$,
  'a member changes a status directly');
reset role;
select is(pg_temp.reminder9(), 'Documents still missing: 1 of 2:false', 'a direct change keeps the title true too');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$update document_links set reminder_task_id = (select min(t.id) from tasks t, fx where t.client_id = fx.a
                                                                   and t.id <> (select reminder_task_id from document_links where id = (select link9 from rx)))
                   where id = (select link9 from rx)$$, '42501', null, 'a link''s reminder cannot be pointed at another task');
-- fix round 2: members never write reminder_task_id; only document_link_create and the foreign key's set-null do
select throws_ok($$update document_links set reminder_task_id = null where id = (select link9 from rx)$$, '42501', null,
  'nor cleared by a member');
select throws_ok($$update document_links set reminder_task_id = (select reminder_task_id from document_links where id = (select link9 from rx))
                   where (created_by, expires_at) = ('44444444-4444-4444-4444-444444444444', now() + interval '1 day')$$, '42501', null, 'nor set by a member on a link that has no reminder');
select throws_ok($$insert into document_links (client_id, contact_id, token_hash, expires_at, created_by, reminder_task_id)
  select a, ca, sha256('x26'::bytea), now() + interval '1 day', '44444444-4444-4444-4444-444444444444',
         (select reminder_task_id from document_links where id = (select link9 from rx)) from fx$$,
  '42501', null, 'nor given by a member to a new link');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$delete from tasks where id = (select reminder_task_id from document_links where id = (select link9 from rx))$$,
  'a member deletes the reminder');
reset role;
select is((select reminder_task_id from document_links where id = (select link9 from rx)), null::bigint, 'the link then points at no task');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$select document_request_review(check9, 'accepted', null) from rx$$, 'reviews still work without a reminder');
-- a contact whose link has a reminder can still be deleted: the cascades take the link, its requests and the task
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select lives_ok($$select pg_temp.link_create(a, cb, null, sha256('tok10'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Photo ID","class":"identity"}]', null) from fx$$, 'a link for Ben with a reminder');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$delete from contacts where id = (select cb from fx)$$, 'the owner deletes Ben');
reset role;
select is((select count(*) from document_links where token_hash = sha256('tok10'::bytea)), 0::bigint, 'and his link goes with him');

-- ---------------------------------------------------------------- dead links: the 51st upload, expired, turned off
reset role;
update document_links set uploads = 49 where id = (select link3 from lx);
set local request.jwt.claims = '';
set local role service_role;
select isnt_empty($$select b.* from fx, lx, link_document_begin(a, h3, check3, 'application/pdf', 1000, '\x00'::bytea, 'v1') b$$,
  'the 50th upload is accepted');
select throws_ok($$select b.* from fx, lx, link_document_begin(a, h3, check3, 'application/pdf', 1000, '\x00'::bytea, 'v1') b$$,
  '22023', 'upload limit', 'the 51st upload is refused (LINK_MAX_FILES)');
reset role;
update document_links set expires_at = now() - interval '1 second' where id = (select link3 from lx);
set local role service_role;
select throws_ok($$select b.* from fx, lx, link_document_begin(a, h3, check3, 'application/pdf', 1000, '\x00'::bytea, 'v1') b$$,
  '22023', 'link not found', 'an expired link refuses uploads, with the same answer');
reset role;
update document_links set expires_at = now() + interval '1 day' where id = (select link3 from lx);
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select lives_ok($$update document_links set revoked_at = now() where id = (select link3 from lx)$$, 'staff turn a link off');
select throws_ok($$update document_links set revoked_at = null where id = (select link3 from lx)$$, '42501', null, 'a turned-off link stays off');
reset role;
set local request.jwt.claims = '';
set local role service_role;
select throws_ok($$select link_document_complete(a, h3, (select vault_document_id from document_requests where id = check3)) from fx, lx$$,
  '22023', 'link not found', 'a turned-off link refuses to complete an upload, with the same answer');

-- ---------------------------------------------------------------- members cannot call the link functions; catalog
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select link_authorize(a, h2, app, null, null) from fx, lx$$, '42501', null, 'authenticated cannot call link functions');
reset role;
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.link_authorize(bigint, bytea, bigint, text, text)',
                             'public.link_document_begin(bigint, bytea, bigint, text, integer, bytea, text)',
                             'public.link_document_complete(bigint, bytea, bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true, false, false, true], 'the link functions are for the service role only');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.document_link_create(bigint, bigint, bigint, timestamptz, jsonb, timestamptz)',
                             'public.document_request_review(bigint, text, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, false, false, true, false], 'document_link_create and document_request_review are for members only');
select is((select string_agg(p.proname || ':' || p.prosecdef, ',' order by p.proname) from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proconfig @> array['search_path=""']
             and p.proname in ('document_link_create', 'document_request_review', 'link_authorize', 'link_document_begin', 'link_document_complete')),
  'document_link_create:false,document_request_review:false,link_authorize:true,link_document_begin:true,link_document_complete:true',
  'the link functions are security definers, the member functions invokers, all with an empty search_path');
select ok((select p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']
                  and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                  and not has_function_privilege('service_role', p.oid, 'execute')
           from pg_proc p where p.oid = 'private.document_links_guard_update()'::regprocedure),
  'the link guard is a postgres-owned definer that no API role may call');
-- fix round 1
select is(array[to_regprocedure('public.link_authorize(bigint, bigint, bigint, text, text)'),
                to_regprocedure('public.link_document_begin(bigint, bigint, bigint, text, integer, bytea, text)'),
                to_regprocedure('public.link_document_complete(bigint, bigint, bigint)')]::text[],
  array[null, null, null]::text[], 'the link functions take the token''s hash: the versions taking a link id are gone');
select ok((select p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']
                  and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                  and not has_function_privilege('service_role', p.oid, 'execute')
           from pg_proc p where p.oid = 'private.document_requests_guard()'::regprocedure),
  'the request guard is a postgres-owned definer that no API role may call');
select is((select array_agg(has_function_privilege(r, 'public.authorization_scope_keys(text)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, true], 'the scope allow-list is readable by members and the service role, whose writes its check runs for');
select is(public.authorization_scope_keys('application'), array['attested', 'issuer', 'lender_ids', 'lender_names', 'product'],
  'the application allow-list (lender_names: Task 18, FR28)');
select is(public.authorization_scope_keys('data_sharing'), array['data_classes', 'lender_classes', 'lender_ids', 'lender_names'],
  'the data sharing allow-list (lender_names: Task 18, FR28)');
-- fix round 1
select is((select array_agg(has_function_privilege(r, 'public.funding_product_options()', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, true], 'the funding product list is readable by members and the service role (FR29)');
select ok((select p.provolatile = 'i' and p.proparallel = 's' and not p.prosecdef and p.proconfig @> array['search_path=""']
           from pg_proc p where p.oid = 'public.funding_product_options()'::regprocedure),
  'the funding product list is immutable, parallel safe, security invoker, with an empty search_path (restated in Task 14b)');
select ok((select p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']
                  and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                  and not has_function_privilege('service_role', p.oid, 'execute')
           from pg_proc p where p.oid = 'private.document_link_reminder_sync()'::regprocedure),
  'the reminder sync is a postgres-owned definer that no API role may call (FR30)');
-- Task 13
select is(public.authorization_scope_keys('share_summary'), array['reports', 'target_client_id', 'target_name'],
  'share_summary may name the receiving business (FR28)');
select is(array(select k || ':' || array_to_string(public.authorization_scope_required(k), '+')
                from unnest(array['e_records', 'data_sharing', 'credit_pull', 'application', 'fee_terms', 'texts', 'privacy_notice',
                                  'report_import', 'share_summary']) k),
  array['e_records:', 'data_sharing:lender_classes', 'credit_pull:', 'application:issuer', 'fee_terms:', 'texts:', 'privacy_notice:',
        'report_import:', 'share_summary:target_client_id+target_name'],
  'the recipient each kind of box must name');
select is((select array_agg(has_function_privilege(r, 'public.authorization_scope_required(text)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, true], 'the recipient list is readable by members and the service role, whose writes its check runs for');
-- fix round 2
select is(array[has_table_privilege('service_role', 'public.document_links', 'delete'), has_table_privilege('service_role', 'public.document_requests', 'delete'),
                has_table_privilege('authenticated', 'public.document_links', 'delete'), has_table_privilege('authenticated', 'public.document_requests', 'delete')],
  array[false, false, false, false], 'no API role deletes a link or a request');
select ok((select p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']
                  and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                  and not has_function_privilege('service_role', p.oid, 'execute')
           from pg_proc p where p.oid = 'private.authorization_scope_valid(jsonb, bigint)'::regprocedure),
  'the scope value check is a postgres-owned definer that no API role may call');
select is(to_regprocedure('private.authorization_scope_valid(jsonb)'), null, 'the scope value check always takes the request''s client (Task 18)');

select * from finish();
rollback;
