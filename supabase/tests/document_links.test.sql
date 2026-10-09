begin;
create extension if not exists pgtap with schema extensions;
select plan(123);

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
-- Dee (no deal): a name and an email longer than a signer holds (fix round 1, minor 2)
insert into contacts (client_id, first_name, email) select id, repeat('n', 300), repeat('e', 400) || '@example.com' from clients where name = 'A';
-- A's texts, published by M: data sharing (versions 1 and 2), texts and application. No fee-terms text.
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select c.id, v.k, v.t, v.b, sha256(convert_to(v.b, 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from clients c, (values (1, 'data_sharing', 'Sharing', 'Sharing v1'), (2, 'data_sharing', 'Sharing with lenders', 'Sharing v2'),
                          (3, 'texts', 'Texts', 'Texts v1'), (4, 'application', 'Application', 'Application v1')) v (n, k, t, b)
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
  (select id from opportunities where name = 'deal-Ana') as deal,
  (select id from opportunities where name = 'deal-Ben') as dealb,
  (select id from authorization_texts where kind = 'data_sharing' and version = 2) as ds2;
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- position:kind:class or authorization kind:title:status of a link's requests
create function pg_temp.requests(p_token text) returns text language sql as $$
  select string_agg(r.position || ':' || r.kind || ':' || coalesce(r.class, r.authorization_kind) || ':' || r.title || ':' || r.status, ',' order by r.position)
  from public.document_requests r join public.document_links l on l.id = r.link_id
  where l.token_hash = sha256(convert_to(p_token, 'UTF8'))
$$;

-- ---------------------------------------------------------------- staff S (MFA done) make links
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;

select isnt_empty($$select document_link_create(a, ca, deal, sha256('tok'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"},{"kind":"authorization","authorization_kind":"data_sharing","scope":{"lender_classes":["mca"]}}]',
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
select lives_ok($$select document_link_create(a, ca, deal, sha256('tok2'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"texts"},{"kind":"document","title":"Photo ID","class":"identity"},
    {"kind":"authorization","authorization_kind":"application","scope":{"attested":{"monthly_revenue_stated":5000000}}},
    {"kind":"authorization","authorization_kind":"data_sharing"},{"kind":"document","title":" Tax return ","class":"tax_return"}]',
  now() + interval '2 days') from fx$$, 'a link asks for several documents and authorizations');
select is(pg_temp.requests('tok2'),
  '1:document:identity:Photo ID:needed,2:document:tax_return:Tax return:needed,3:authorization:data_sharing:Sharing with lenders:needed,'
  || '4:authorization:application:Application:needed,5:authorization:texts:Texts:needed',
  'documents keep their order, then authorizations follow in the AUTH_KINDS order');
select is((select title from tasks order by id desc limit 1), 'Documents still missing: 2 of 2', 'the reminder counts the documents only');
select lives_ok($$select document_link_create(a, ca, null, sha256('tok3'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Voided check","class":"business_document"}]', null) from fx$$, 'a link need not be on a deal');
select lives_ok($$select document_link_create(a, ca, null, sha256('tok50'::bytea), now() + interval '14 days',
  (select jsonb_agg(jsonb_build_object('kind', 'document', 'title', 'Page ' || n, 'class', 'business_document')) from generate_series(1, 50) n), null) from fx$$,
  'a link asks for up to 50 items (LINK_MAX_ITEMS)');

-- refusals
select throws_ok($$select document_link_create(a, ca, deal, sha256('x1'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"fee_terms"}]', now()) from fx$$,
  '22023', null, 'an authorization with no published text cannot be requested');
select throws_ok($$select document_link_create(a, ca, null, sha256('x2'::bytea), now() + interval '14 days',
  (select jsonb_agg(jsonb_build_object('kind', 'document', 'title', 'Page ' || n, 'class', 'business_document')) from generate_series(1, 51) n), null) from fx$$,
  '22023', null, 'a link asks for at most 50 items');
select throws_ok($$select document_link_create(a, ca, null, sha256('x3'::bytea), now() + interval '14 days', '[]', null) from fx$$,
  '22023', null, 'a link asks for at least one item');
select throws_ok($$select document_link_create(a, ca, null, sha256('x4'::bytea), now() + interval '14 days', '[{"kind":"offer"}]', null) from fx$$,
  '22023', null, 'a link asks for documents, stips and authorizations');
select throws_ok($$select document_link_create(a, ca, deal, sha256('x5'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"attested":{"monthly_revenue_stated":"5000000"}}}]', null) from fx$$,
  '23514', null, 'attested figures are integer cents');
select throws_ok($$select document_link_create(a, ca, deal, sha256('x6'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"attested":{"credit_score":700}}}]', null) from fx$$,
  '23514', null, 'only revenue, income and debt are attested');
select throws_ok($$select document_link_create(a, ca, null, sha256('x7'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"attested":{"monthly_revenue_stated":5000000}}}]', null) from fx$$,
  '22023', null, 'attested figures need the deal they are for');
select throws_ok($$select document_link_create(a, ca, dealb, sha256('x8'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '22023', null, 'the deal must be the contact''s');
select throws_ok($$select document_link_create(a, ca, null, sha256('x9'::bytea), now() - interval '1 minute',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '22023', null, 'a link expires in the future');
select throws_ok($$select document_link_create(a, ca, null, substring(sha256('x10'::bytea) from 1 for 31), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '23514', null, 'the stored hash is 32 bytes');
select throws_ok($$select document_link_create(a, ca, null, sha256('tok'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '23505', null, 'two links never share a token');
select throws_ok($$select document_link_create(a, ca, null, sha256('x11'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements"}]', null) from fx$$,
  '23514', null, 'a requested document names its vault class');
select throws_ok($$select document_link_create(a, ca, null, sha256('x12'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Statement for SSN 123-45-6789","class":"bank_statement"}]', null) from fx$$,
  'CR020', null, 'a requested title holds no sensitive number');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, title, class)
  select l.client_id, l.id, 'document', 51, 'One more', 'identity' from document_links l where l.token_hash = sha256('tok50'::bytea)$$,
  '23514', null, 'the database holds a link to 50 requests, also for a direct insert');
-- fix round 1: the scope keys a grant may record (FR27), an empty attestation, the expiry ceiling, MFA
select throws_ok($$select document_link_create(a, ca, deal, sha256('x15'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"data_sharing","scope":{"lender_names":["Lender X"]}}]', null) from fx$$,
  '22023', null, 'a scope key outside its kind''s allow-list is refused');
select throws_ok($$select document_link_create(a, ca, deal, sha256('x16'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"texts","scope":{"lender_ids":[7]}}]', null) from fx$$,
  '22023', null, 'a key allowed for one kind is refused on another');
select throws_ok($$select document_link_create(a, ca, deal, sha256('x17'::bytea), now() + interval '14 days',
  format('[{"kind":"authorization","authorization_kind":"application","scope":{"opportunity_id":%s}}]', dealb)::jsonb, null) from fx$$,
  '22023', null, 'the reserved key opportunity_id is refused');
select throws_ok($$select document_link_create(a, ca, deal, sha256('x18'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"data_sharing","scope":{"signer":{"name":"Someone else"}}}]', null) from fx$$,
  '22023', null, 'the reserved key signer is refused');
select throws_ok($$insert into document_requests (client_id, link_id, kind, position, authorization_kind, text_id, scope)
  select l.client_id, l.id, 'authorization', 2, 'data_sharing', fx.ds2, '{"signer": {"name": "Someone else"}}'
  from document_links l, fx where l.token_hash = sha256('tok3'::bytea)$$,
  '23514', null, 'the allow-list also holds for a direct insert');
select throws_ok($$select document_link_create(a, ca, deal, sha256('x19'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"attested":{}}}]', null) from fx$$,
  '23514', null, 'an empty attestation is refused');
select throws_ok($$select document_link_create(a, ca, null, sha256('x20'::bytea), now() + interval '1 year 1 day',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '23514', null, 'a link lives at most a year');
select throws_ok($$update document_links set expires_at = now() + interval '2 years' where token_hash = sha256('tok'::bytea)$$,
  '23514', null, 'nor can its expiry be stretched past a year');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select throws_ok($$select document_link_create(a, ca, null, sha256('x21'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '42501', null, 'an owner without MFA (aal1) cannot make a link');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;

-- the link's columns: only its expiry changes, and it is turned off once
select lives_ok($$update document_links set expires_at = now() + interval '7 days' where token_hash = sha256('tok'::bytea)$$,
  'staff change a link''s expiry');
select throws_ok($$update document_links set token_hash = sha256('other'::bytea) where token_hash = sha256('tok'::bytea)$$,
  '42501', null, 'a link''s token cannot change');
select throws_ok($$update document_links set uploads = 5 where token_hash = sha256('tok'::bytea)$$,
  '42501', null, 'members cannot change the upload count');
select throws_ok($$delete from document_links$$, '42501', null, 'links are turned off, not deleted');

do $$ begin perform pg_temp.as('77777777-7777-7777-7777-777777777777', 'aal2'); end $$;
select throws_ok($$select document_link_create(a, ca, null, sha256('x13'::bytea), now() + interval '14 days',
  '[{"kind":"document","title":"Bank statements","class":"bank_statement"}]', null) from fx$$,
  '42501', null, 'staff not assigned to the client cannot make a link');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select document_link_create(a, ca, null, sha256('x14'::bytea), now() + interval '14 days',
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

-- ---------------------------------------------------------------- staff S review the upload
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$select document_request_review(bank, 'replace', '  ') from lx$$, '22023', null, 'asking for a replacement needs a reason');
select throws_ok($$select document_request_review(bank, 'replace', 'SSN 123-45-6789 is unreadable') from lx$$, 'CR020', null,
  'a reason holds no sensitive number');
select throws_ok($$select document_request_review(bank, 'received', null) from lx$$, '22023', null, 'staff accept or ask to replace');
select throws_ok($$select document_request_review(photo, 'accepted', null) from lx$$, '22023', null, 'a document not received yet is not reviewed');
select throws_ok($$select document_request_review(ds, 'accepted', null) from lx$$, '22023', null, 'an authorization is not reviewed');
select lives_ok($$select document_request_review(bank, 'replace', ' Page 2 is missing ') from lx$$, 'staff ask the client to replace a file');
select is((select row(status, reason)::text from document_requests where id = (select bank from lx)), '(replace,"Page 2 is missing")',
  'the request asks for a replacement, with the reason');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok($$select document_request_review(bank, 'accepted', null) from lx$$, '42501', null, 'another agency cannot review the request');

-- ruling FR27: what the client is asked is frozen; members change only a received file's review
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$update document_requests set scope = '{"lender_classes": ["mca", "term"]}' where id = (select ds from lx)$$, '42501', null,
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
reset role;
set local request.jwt.claims = '';
set local role service_role;
select throws_ok($$update document_requests set scope = '{}' where id = (select ds from lx)$$, '42501', null,
  'no role, the service role included, changes what the client is asked');
reset role;

-- the client uploads the replacement
reset role;
set local request.jwt.claims = '';
set local role service_role;
select isnt_empty($$select b.* from fx, lx, link_document_begin(a, h1, bank, 'image/png', 2000, '\x01'::bytea, 'v1') b$$,
  'a file asked to be replaced takes a new upload');
select is((select d.file_name from vault_documents d where d.id = (select vault_document_id from document_requests where id = (select bank from lx))),
  'bank-statement-2.png', 'the request now points at the new upload, named as the next file of its class');
select lives_ok($$select link_document_complete(a, h1, (select vault_document_id from document_requests where id = bank)) from fx, lx$$,
  'the replacement completes');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select lives_ok($$select document_request_review(bank, 'accepted', null) from lx$$, 'staff accept the replacement');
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
  '{"lender_classes": ["mca"], "signer": {"name": "Ana Lopez", "email": "ana@example.com", "phone": "+15555550100"}}'::jsonb,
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
  jsonb_build_object('attested', jsonb_build_object('monthly_revenue_stated', 5000000), 'opportunity_id', (select deal from fx)),
  'an application grant names its deal and the attested figures');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select throws_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 6000000}' where id = (select deal from fx)$$, 'CR021', null,
  'the new attestation locks the figures');

-- ---------------------------------------------------------------- fix round 1: the lock per figure, the deal at tick time, the signer
-- link 4 attests the debt only; links 5 and 6 test the deal when the client ticks; link 7 is Dee's (no deal)
select lives_ok($$select document_link_create(a, ca, deal, sha256('tok4'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"attested":{"monthly_debt_stated":100000}}}]', null) from fx$$,
  'a link asks to attest the debt only');
select lives_ok($$select document_link_create(a, ca, deal, sha256('tok5'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"lender_ids":[7],"product":"Term loan"}}]', null) from fx$$,
  'a link asks for an application authorization');
select lives_ok($$select document_link_create(a, cb, dealb, sha256('tok6'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"application","scope":{"attested":{"monthly_revenue_stated":4000000}}}]', null) from fx$$,
  'a link on Ben''s deal asks to attest a figure');
select lives_ok($$select document_link_create(a, cd, null, sha256('tok7'::bytea), now() + interval '14 days',
  '[{"kind":"authorization","authorization_kind":"data_sharing"}]', null) from fx$$, 'a link for Dee');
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
           from unnest(array['public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz)',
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
select is(public.authorization_scope_keys('application'), array['attested', 'issuer', 'lender_ids', 'product'], 'the application allow-list');

select * from finish();
rollback;
